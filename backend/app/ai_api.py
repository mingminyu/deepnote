"""AI chat proxy for the analysis notebook harness.

The browser sends the selected model's connection settings (which the user
configured under AI Models -> Model Management) together with the conversation
history and the current cell's code.  This module forwards the request to the
configured provider using the server-side HTTP client, so the API key never
has to be exposed to a third-party gateway via browser CORS, and returns the
assistant's reply with any fenced code block extracted for direct insertion
into the notebook cell.
"""

from __future__ import annotations

import json
import os
import re
from typing import Any, Iterator

import httpx2
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from .api import current_user, require
from .auth import decrypt_password, encrypt_password
from .db import connect, now_iso
from .reference_api import load_reference_context, recall_candidates

router = APIRouter()

ANALYSIS_PERMISSION = "menu:workspace.analysis"
MODELS_PERMISSION = "menu:aiModels.models"

# Guard against accidentally huge payloads reaching the LLM provider.
_MAX_MESSAGES = 40
_MAX_CODE_CHARS = 100_000
_MAX_TIMEOUT_SECONDS = 120

_FENCE_RE = re.compile(r"```([A-Za-z0-9+#_-]*)\s*\n(.*?)```", re.DOTALL)


def _no_proxy_client() -> httpx2.Client:
    """Build an HTTP client that ignores the shell's HTTP(S)_PROXY variables.

    The desktop host injects a sandbox proxy via HTTP_PROXY/HTTPS_PROXY.  Since
    httpx honours those by default (trust_env=True), outbound calls to a user's
    custom model API get routed through that proxy, which rejects unknown hosts
    with ``502 Bad Gateway``.  Model traffic must go straight to the configured
    endpoint, so we explicitly disable environment trust here.
    """
    return httpx2.Client(timeout=_MAX_TIMEOUT_SECONDS, trust_env=False)


def _request(method: str, url: str, **kwargs: Any) -> httpx2.Response:
    """Send a request with the no-proxy client, converting network failures
    into an actionable 502 instead of leaking an unhandled 500."""
    try:
        with _no_proxy_client() as client:
            return client.request(method, url, **kwargs)
    except httpx2.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=(
                f"无法连接模型 API（{url}）：{exc}；"
                "请确认地址正确、服务已启动，且该地址可被服务端直接访问"
            ),
        ) from None


def _upstream_error(status: int, text: str) -> HTTPException:
    """Surface upstream failures with an actionable hint for proxy errors."""
    snippet = (text or "").strip().replace("\n", " ")[:500]
    hint = ""
    if status == 502 or "bad gateway" in snippet.lower():
        hint = (
            "；若使用了代理，请确认模型 API 地址可被服务端直接访问"
        )
    return HTTPException(
        status_code=502,
        detail=f"模型请求失败（{status}）：{snippet}{hint}",
    )


class AiChatMessage(BaseModel):
    role: str = Field(pattern="^(user|assistant|system)$")
    content: str = Field(default="", max_length=50_000)
    """消息附带的截图，data:image/*;base64, 格式；一般只随最新一条用户消息携带。"""
    images: list[str] = Field(default_factory=list, max_length=4)

    @field_validator("images")
    @classmethod
    def _validate_images(cls, value: list[str]) -> list[str]:
        for item in value:
            if not item.startswith("data:image/") or ";base64," not in item:
                raise ValueError("图片必须是 data:image/*;base64, 格式")
            if len(item) > 8_000_000:
                raise ValueError("单张图片超过大小限制（约 6MB）")
        return value


class AiProviderConfig(BaseModel):
    protocol: str = Field(default="openai-chat")
    apiBaseUrl: str = Field(default="", max_length=2_000)
    apiKey: str = Field(default="", max_length=4_000)
    modelId: str = Field(default="", max_length=200)
    providerKind: str = Field(default="", max_length=50)
    providerKey: str = Field(default="", max_length=100)


class AiChatRequest(BaseModel):
    messages: list[AiChatMessage] = Field(default_factory=list, max_length=_MAX_MESSAGES)
    currentCode: str = Field(default="", max_length=_MAX_CODE_CHARS)
    language: str = Field(default="python", max_length=20)
    provider: AiProviderConfig
    referenceIds: list[int] = Field(default_factory=list, max_length=20)
    """用户手动勾选的历史参考内容 ID。"""
    autoRecall: bool = False
    """开启后自动从历史参考库中召回相关条目并注入上下文（一次性混合检索）。"""
    agenticRecall: bool = False
    """Agentic 模式：模型通过 search_references 工具自主多轮检索历史参考（优先生效）。"""
    dictionaryKnowledge: bool = False
    """Agentic 模式下将数据字典外挂为知识库：暴露 search_data_dictionary 工具供模型探索相关数据表。"""


# Agentic 召回的 ReAct 协议：模型每轮回复要么发起一次检索，要么给出最终回答；
# 系统解析 Action 并把 Observation 作为 user 消息追加，循环至最终回答或次数上限。
_AGENTIC_MAX_STEPS = 4
_AGENTIC_ACTION_RE = re.compile(
    r"Action:\s*(search_references|search_data_dictionary)\(\s*"
    r"(?:query\s*=\s*)?[\"'“”]([^\"'“”]+)[\"'“”]\s*\)",
    re.IGNORECASE,
)
_AGENTIC_OBSERVATION_CAP = 4500


def _chunk_text(text: str, size: int = 160) -> list[str]:
    return [text[index : index + size] for index in range(0, len(text), size)] or [""]


def _search_dictionary_observation(
    owner_id: int,
    query: str,
    per_table_fields: int = 8,
    max_chars: int = _AGENTIC_OBSERVATION_CAP,
) -> tuple[str, list[str]]:
    """数据字典知识库检索：按关键词匹配表名 / 说明 / 分类与字段名 / 字段注释。

    返回 ``(observation_text, surfaced_qualified_names)``——命中表按得分排序，
    每张表列出匹配字段（含类型与注释），供模型选择正确的表与字段编写业务 SQL。
    当查询恰好命中某张表（全限定名或裸表名）时返回该表**完整字段结构**——这是
    Agentic 编写 SQL 的第二轮检索（第一轮找表、第二轮取表结构）。
    """
    cleaned_query = (query or "").strip().strip("`").lower()
    keywords = [
        kw
        for kw in re.split(r"[\s,;，；_]+", cleaned_query)
        if len(kw) >= 2
    ][:6]
    with connect() as conn:
        table_rows = conn.execute(
            "SELECT id, database_name, table_name, description, category "
            "FROM data_dictionary_tables"
        ).fetchall()
        field_rows = conn.execute(
            "SELECT table_id, field_name, field_type, description "
            "FROM data_dictionary_fields ORDER BY sort_order, id"
        ).fetchall()
    fields_by_table: dict[int, list[dict[str, Any]]] = {}
    for field in field_rows:
        fields_by_table.setdefault(field["table_id"], []).append(
            {
                "field_name": field["field_name"],
                "field_type": field["field_type"],
                "description": field["description"],
            }
        )

    # 表名直查：query 恰好等于某张表（全限定名或裸表名）→ 返回完整字段结构。
    if cleaned_query:
        for table in table_rows:
            qualified = f"{table['database_name']}.{table['table_name']}".lower()
            bare = table["table_name"].lower()
            if cleaned_query in (qualified, bare):
                fields = fields_by_table.get(table["id"], [])[:40]
                qualified_display = f"{table['database_name']}.{table['table_name']}"
                description = f" —— {table['description']}" if table["description"] else ""
                field_lines = "\n".join(
                    f"  - {field['field_name']}（{field['field_type']}）"
                    + (f"：{field['description']}" if field["description"] else "")
                    for field in fields
                )
                text = (
                    f"### [表] {qualified_display}{description}\n"
                    f"完整字段结构（{len(fields)} 个字段）：\n{field_lines}\n\n"
                    "请基于以上字段结构编写 SQL；若还需要其他表或口径的信息，可继续检索。"
                )
                return text[:max_chars], [qualified_display]

    scored: list[tuple[float, Any, list[dict[str, Any]]]] = []
    for table in table_rows:
        score = 0.0
        matched_fields: list[dict[str, Any]] = []
        table_text = (
            f"{table['database_name']} {table['table_name']} "
            f"{table['description'] or ''} {table['category'] or ''}"
        ).lower()
        for keyword in keywords:
            if keyword in table_text:
                score += 3.0
        for field in fields_by_table.get(table["id"], []):
            field_text = f"{field['field_name']} {field['description']}".lower()
            if any(keyword in field_text for keyword in keywords):
                score += 1.0
                if len(matched_fields) < per_table_fields:
                    matched_fields.append(field)
        if score > 0:
            scored.append((score, table, matched_fields))
    scored.sort(key=lambda item: (-item[0], item[1]["table_name"]))
    if not scored:
        return (
            "数据字典中未找到相关表。可尝试表名 / 字段名 / 业务关键词，或直接给出最终回答。",
            [],
        )
    blocks: list[str] = []
    surfaced: list[str] = []
    for _score, table, matched_fields in scored[:5]:
        qualified = f"{table['database_name']}.{table['table_name']}"
        surfaced.append(qualified)
        field_lines = "\n".join(
            f"  - {field['field_name']}（{field['field_type']}）"
            + (f"：{field['description']}" if field["description"] else "")
            for field in matched_fields
        )
        description = f" —— {table['description']}" if table["description"] else ""
        blocks.append(
            f"### [表] {qualified}{description}\n"
            f"匹配字段（{len(matched_fields)} 个，共 "
            f"{len(fields_by_table.get(table['id'], []))} 个字段）:\n{field_lines}"
        )
    return ("\n\n".join(blocks))[:max_chars], surfaced


def _search_references_observation(
    owner_id: int,
    query: str,
    per_item: int = 1200,
    max_chars: int = _AGENTIC_OBSERVATION_CAP,
) -> tuple[str, list[int], list[dict[str, Any]]]:
    """Run the model-chosen query through hybrid recall and format an Observation.

    Returns ``(observation_text, surfaced_ids, surfaced_details)``.
    """
    with connect() as conn:
        ids = recall_candidates(conn, owner_id, query, top_n=5)
        if not ids:
            return (
                "未找到相关参考内容。可尝试更换检索关键词（如表名 / 字段名 / 指标名），"
                "或直接给出最终回答。",
                [],
                [],
            )
        prompt, used, details = load_reference_context(
            conn, owner_id, ids, max_chars=max_chars, per_item=per_item, include_intro=False
        )
    return prompt or "未找到相关参考内容。", used, details


def _agentic_reply_events(
    config: AiProviderConfig,
    messages: list[dict[str, Any]],
    owner_id: int,
    used_refs: list[int],
    reference_details: list[dict[str, Any]],
    include_dictionary: bool = False,
    reply_fn: Any = None,
) -> Iterator[tuple[str, dict[str, Any]]]:
    """Agentic ReAct loop: the model drives reference / dictionary tool calls.

    Tools (``include_dictionary`` adds the data-dictionary knowledge base):
    ``search_references(query)`` 检索历史参考；``search_data_dictionary(query)``
    检索数据字典表与字段结构。Yields ``("status"|"delta"|"done", data)`` tuples;
    intermediate Thought / Action text never reaches the notebook; only the
    final answer is streamed. ``used_refs`` / ``reference_details`` are
    extended in place with every reference surfaced through tool observations.
    """
    streamer = reply_fn or (lambda msgs: _iter_reply_stream(config, msgs))
    protocol_messages = list(messages)
    protocol_messages.append(
        {
            "role": "system",
            "content": (
                "## 参考检索工具（Agentic 模式）\n"
                "你可以检索用户的历史参考内容（此前存入的笔记单元格快照：口径说明、"
                "代码片段、表结构等）。每轮回复只能是以下两种形式之一：\n"
                "1. 需要检索时输出：\n"
                "Thought: <一句话说明检索目的>\n"
                "Action: search_references(query=\"<检索词，可用中文、表名或字段名>\")\n"
                "系统会以 Observation 返回相关参考内容或「未找到」，然后你再继续。\n"
                + (
                    "另外，数据字典已作为知识库外挂，编写业务 SQL 时建议至少检索两轮：\n"
                    "第一轮 Action: search_data_dictionary(query=\"<业务关键词，如指标名 / 环节名>\") 找到相关数据表；\n"
                    "第二轮 Action: search_data_dictionary(query=\"<选定表的表名>\") 获取该表的完整字段结构（含注释）；\n"
                    "确认表结构与口径后再输出最终 SQL。检索上限 4 次，与 search_references 合计。\n"
                    if include_dictionary
                    else ""
                )
                + "2. 无需检索或检索充分时：直接输出最终回答（不得再包含 Action:）。\n"
                "最多可检索 4 次。最终回答中引用参考内容时标注来源（参考标题与来源笔记），"
                "markdown 类参考以 Markdown 原文呈现，不要包进代码围栏。"
            ),
        }
    )

    tool_calls = 0
    final_reply: str | None = None
    agent_steps: list[dict[str, Any]] = []
    for _step in range(_AGENTIC_MAX_STEPS + 2):
        reply = "".join(streamer(protocol_messages))
        action_match = _AGENTIC_ACTION_RE.search(reply)
        if action_match is None:
            final_reply = reply
            break
        if tool_calls >= _AGENTIC_MAX_STEPS:
            # 仍有检索意图但已达上限：注入提示后做最后一次生成，结果强制作为最终回答。
            protocol_messages.append(
                {"role": "assistant", "content": reply}
            )
            protocol_messages.append(
                {
                    "role": "user",
                    "content": "Observation: 已达检索次数上限，请直接给出最终回答，不要再包含 Action。",
                }
            )
            final_reply = (
                _AGENTIC_ACTION_RE.sub("", "".join(streamer(protocol_messages))).strip()
                or reply
            )
            break
        tool_name = action_match.group(1).lower()
        query = action_match.group(2).strip()
        if tool_name == "search_data_dictionary" and not include_dictionary:
            # 知识库未挂载时模型幻觉出了该工具：不执行，引导其直接回答。
            protocol_messages.append({"role": "assistant", "content": reply})
            protocol_messages.append(
                {
                    "role": "user",
                    "content": "Observation: search_data_dictionary 工具未开启（数据字典知识库未挂载）。请基于已有信息直接给出最终回答。",
                }
            )
            continue
        tool_calls += 1
        thought_match = re.search(
            r"Thought:\s*([^\n]+)", reply[: action_match.start()], re.IGNORECASE
        )
        thought = thought_match.group(1).strip() if thought_match else ""
        yield "status", {
            "text": (
                f"正在检索{'数据字典' if tool_name == 'search_data_dictionary' else '历史参考'}"
                f"（{tool_calls}/{_AGENTIC_MAX_STEPS}）：{query[:60]}"
            )
        }
        if tool_name == "search_data_dictionary":
            observation, surfaced = _search_dictionary_observation(owner_id, query)
        else:
            observation, surfaced_ids, surfaced_details = _search_references_observation(
                owner_id, query
            )
            surfaced = [detail["title"] for detail in surfaced_details]
            for ref_id in surfaced_ids:
                if ref_id not in used_refs:
                    used_refs.append(ref_id)
            for detail in surfaced_details:
                if detail["id"] not in {item["id"] for item in reference_details}:
                    reference_details.append(detail)
        agent_steps.append(
            {
                "step": tool_calls,
                "tool": tool_name,
                "thought": thought,
                "query": query,
                "found": surfaced,
            }
        )
        protocol_messages.append({"role": "assistant", "content": reply})
        protocol_messages.append({"role": "user", "content": f"Observation:\n{observation}"})

    if final_reply is None:
        final_reply = ""

    for chunk in _chunk_text(final_reply):
        yield "delta", {"text": chunk}
    code, code_language = _extract_code(final_reply)
    yield "done", {
        "reply": final_reply,
        "code": code,
        "codeLanguage": code_language,
        "model": config.modelId if config else "",
        "usedReferences": used_refs,
        "referenceDetails": reference_details,
        "agentSteps": agent_steps,
    }


class AiChatResponse(BaseModel):
    reply: str
    code: str = ""
    """回复中提取出的代码块内容。"""
    codeLanguage: str = ""
    """代码块的围栏语言标签（如 python/sql），无标签时为空。"""
    model: str = ""
    usedReferences: list[int] = Field(default_factory=list)
    """本轮实际注入 system prompt 的参考内容 ID。"""
    referenceDetails: list[dict[str, Any]] = Field(default_factory=list)
    """注入参考的来源明细（id / title / language / notebookName / cellIndex）。"""
    agentSteps: list[dict[str, Any]] = Field(default_factory=list)
    """Agentic 检索过程（step / thought / query / found），供单元查看思考与决策。"""


# --------------------------------------------------------------------------- #
# 模型提供商配置持久化（AI模型 → 模型管理，按用户隔离，apiKey 加密落库）
# --------------------------------------------------------------------------- #
class AiModelEntryIn(BaseModel):
    modelId: str = Field(default="", max_length=200)
    displayName: str = Field(default="", max_length=200)
    contextWindow: str = Field(default="", max_length=40)
    maxOutput: str = Field(default="", max_length=40)
    inputText: bool = False
    inputImage: bool = False
    reasoning: bool = False
    reasoningLevels: list[dict[str, Any]] = Field(default_factory=list, max_length=10)


class AiModelProviderIn(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    kind: str = Field(default="custom", max_length=20)
    name: str = Field(default="", max_length=120)
    status: str = Field(default="configured", max_length=20)
    providerKey: str = Field(default="", max_length=100)
    apiKey: str = Field(default="", max_length=4_000)
    providerId: str = Field(default="", max_length=200)
    displayName: str = Field(default="", max_length=200)
    protocol: str = Field(default="openai-chat", max_length=50)
    apiBaseUrl: str = Field(default="", max_length=2_000)
    models: list[AiModelEntryIn] = Field(default_factory=list, max_length=100)


class AiModelProvidersPut(BaseModel):
    providers: list[AiModelProviderIn] = Field(default_factory=list, max_length=50)


def _provider_public(row: Any) -> dict[str, Any]:
    try:
        models = json.loads(row["models"] or "[]")
    except (ValueError, TypeError):
        models = []
    if not isinstance(models, list):
        models = []
    api_key = ""
    if row["api_key_enc"]:
        api_key = decrypt_password(row["api_key_enc"]) or ""
    return {
        "id": row["provider_key"],
        "kind": row["kind"],
        "name": row["name"],
        "status": row["status"],
        "providerKey": row["vendor_key"],
        "apiKey": api_key,
        "providerId": row["provider_id"],
        "displayName": row["display_name"],
        "protocol": row["protocol"],
        "apiBaseUrl": row["api_base_url"],
        "models": models,
    }


@router.get("/ai/model-providers")
def get_ai_model_providers(
    user: dict[str, Any] = Depends(current_user),
) -> dict[str, Any]:
    """Current user's saved provider configuration (decrypted apiKey included:
    it is the user's own credential and the UI re-displays / edits it)."""
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM ai_model_providers WHERE owner_id = ? ORDER BY sort_order, id",
            (user["id"],),
        ).fetchall()
    return {"providers": [_provider_public(row) for row in rows]}


@router.put("/ai/model-providers")
def put_ai_model_providers(
    body: AiModelProvidersPut,
    user: dict[str, Any] = Depends(require(MODELS_PERMISSION)),
) -> dict[str, Any]:
    """Replace the user's whole provider list (mirrors the manager's
    save-the-full-array model). Duplicate provider ids keep the first one."""
    ts = now_iso()
    seen: set[str] = set()
    records: list[tuple[Any, ...]] = []
    for index, provider in enumerate(body.providers):
        key = provider.id.strip()
        if not key or key.lower() in seen:
            continue
        seen.add(key.lower())
        records.append(
            (
                user["id"],
                key,
                provider.kind.strip() or "custom",
                provider.name.strip(),
                provider.status.strip() or "configured",
                provider.providerKey.strip(),
                provider.providerId.strip(),
                provider.displayName.strip(),
                provider.protocol.strip() or "openai-chat",
                provider.apiBaseUrl.strip(),
                encrypt_password(provider.apiKey) if provider.apiKey else "",
                json.dumps(
                    [entry.model_dump() for entry in provider.models],
                    ensure_ascii=False,
                ),
                index,
                ts,
                ts,
            )
        )
    with connect() as conn:
        conn.execute("DELETE FROM ai_model_providers WHERE owner_id = ?", (user["id"],))
        conn.executemany(
            "INSERT INTO ai_model_providers "
            "(owner_id, provider_key, kind, name, status, vendor_key, provider_id, "
            "display_name, protocol, api_base_url, api_key_enc, models, sort_order, "
            "created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            records,
        )
        rows = conn.execute(
            "SELECT * FROM ai_model_providers WHERE owner_id = ? ORDER BY sort_order, id",
            (user["id"],),
        ).fetchall()
    return {"providers": [_provider_public(row) for row in rows]}


def _system_prompt(language: str, current_code: str) -> str:
    lang = "SQL" if language == "sql" else "Python"
    base = (
        "你是数据分析笔记本里的编程助手。根据用户要求编写或修改代码。"
        "只输出最终代码，用单个代码块包裹；如需说明，请在代码块外简要给出。"
    )
    base += (
        "\n\n重要约定：SQL 任务（查询、聚合、过滤、建表等数仓操作）一律直接输出"
        "```sql 代码块中的纯 SQL 语句；禁止编写 Python 连接数据库或用 Python 执行 "
        "SQL 的代码——SQL 单元会由笔记本通过已配置的数据源直接执行，无需任何连接代码。"
        "只有数据处理、可视化等真正的 Python 任务才输出```python 代码块。"
        "用户消息可能附带截图：如截图与任务相关，请结合截图内容理解需求。"
    )
    if current_code.strip():
        base += (
            f"\n\n当前单元中的现有 {lang} 代码（用户要求基于此修改/续写）：\n"
            f"```{lang.lower()}\n{current_code}\n```"
        )
    return base


def _extract_code(text: str) -> tuple[str, str]:
    """Return (first code block, its fence language tag); tag empty when absent."""
    matches = _FENCE_RE.findall(text or "")
    if not matches:
        return "", ""
    # Prefer a python/sql tagged block; otherwise take the longest block.
    for tag, body in matches:
        if tag.lower() in ("python", "py", "sql"):
            return body.strip("\n"), tag.lower()
    longest = max(matches, key=lambda item: len(item[1]), default=None)
    if longest is None:
        return "", ""
    return longest[1].strip("\n"), (longest[0] or "").lower()


def _split_image(image: str) -> tuple[str, str]:
    """data:image/png;base64,xxx -> ("image/png", "xxx")。"""
    head, _, data = image.partition(";base64,")
    mime = head.removeprefix("data:") or "image/png"
    return mime, data


def _openai_content(message: dict[str, Any]) -> Any:
    """OpenAI 协议消息体：带截图时转为 text + image_url 分段。"""
    images = message.get("images") or []
    if not images or message["role"] == "system":
        return message["content"]
    parts: list[dict[str, Any]] = [{"type": "text", "text": message["content"]}]
    parts.extend(
        {"type": "image_url", "image_url": {"url": image}} for image in images
    )
    return parts


def _anthropic_content(message: dict[str, Any]) -> list[dict[str, Any]]:
    """Anthropic 协议消息体：text + image(base64) 内容块。"""
    blocks: list[dict[str, Any]] = []
    for image in message.get("images") or []:
        mime, data = _split_image(image)
        blocks.append(
            {
                "type": "image",
                "source": {"type": "base64", "media_type": mime, "data": data},
            }
        )
    if message["content"]:
        blocks.append({"type": "text", "text": message["content"]})
    return blocks


def _gemini_parts(message: dict[str, Any]) -> list[dict[str, Any]]:
    """Gemini 协议消息体：text + inline_data 分段。"""
    parts: list[dict[str, Any]] = []
    if message["content"]:
        parts.append({"text": message["content"]})
    for image in message.get("images") or []:
        mime, data = _split_image(image)
        parts.append({"inline_data": {"mime_type": mime, "data": data}})
    return parts or [{"text": ""}]


def _openai_chat(config: AiProviderConfig, messages: list[dict[str, Any]]) -> str:
    base = (config.apiBaseUrl or "").strip().rstrip("/")
    if not base:
        raise HTTPException(status_code=400, detail="模型管理未配置 API 地址")
    if not config.modelId:
        raise HTTPException(status_code=400, detail="模型管理未配置模型 ID")
    url = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if config.apiKey:
        headers["Authorization"] = f"Bearer {config.apiKey}"
    payload = {
        "model": config.modelId,
        "messages": [
            {"role": m["role"], "content": _openai_content(m)} for m in messages
        ],
        "stream": False,
    }
    response = _request("POST", url, headers=headers, json=payload)
    if response.status_code >= 400:
        raise _upstream_error(response.status_code, response.text)
    data = response.json()
    try:
        return data["choices"][0]["message"]["content"] or ""
    except (KeyError, IndexError, TypeError):
        raise HTTPException(status_code=502, detail="模型返回格式无法解析") from None


def _anthropic(config: AiProviderConfig, messages: list[dict[str, Any]]) -> str:
    base = (config.apiBaseUrl or "").strip().rstrip("/")
    if not base:
        base = "https://api.anthropic.com/v1"
    if not config.modelId:
        raise HTTPException(status_code=400, detail="模型管理未配置模型 ID")
    if base.endswith("/messages"):
        url = base
    elif base.endswith("/v1"):
        url = f"{base}/messages"
    else:
        # Anthropic 标准对话路径是 /v1/messages；用户常只填裸域名，自动补 /v1。
        url = f"{base}/v1/messages"
    system = "\n".join(m["content"] for m in messages if m["role"] == "system")
    chat = [m for m in messages if m["role"] != "system"]
    headers = {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
    }
    if config.apiKey:
        headers["Authorization"] = f"Bearer {config.apiKey}"
    payload: dict[str, Any] = {
        "model": config.modelId,
        "messages": [
            {"role": m["role"], "content": _anthropic_content(m)} for m in chat
        ],
        "max_tokens": 4096,
    }
    if system:
        payload["system"] = system
    response = _request("POST", url, headers=headers, json=payload)
    if response.status_code >= 400:
        raise _upstream_error(response.status_code, response.text)
    data = response.json()
    try:
        return "".join(
            block.get("text", "")
            for block in data.get("content", [])
            if block.get("type") == "text"
        )
    except (TypeError, AttributeError):
        raise HTTPException(status_code=502, detail="模型返回格式无法解析") from None


def _gemini(config: AiProviderConfig, messages: list[dict[str, Any]]) -> str:
    base = (config.apiBaseUrl or "").strip().rstrip("/")
    if not base:
        base = "https://generativelanguage.googleapis.com/v1beta"
    if not config.modelId:
        raise HTTPException(status_code=400, detail="模型管理未配置模型 ID")
    model = config.modelId
    url = (
        f"{base}/models/{model}:generateContent"
        if "/models/" not in base
        else f"{base}:generateContent"
    )
    system = "\n".join(m["content"] for m in messages if m["role"] == "system")
    contents = []
    for m in messages:
        if m["role"] == "system":
            continue
        role = "model" if m["role"] == "assistant" else "user"
        contents.append({"role": role, "parts": _gemini_parts(m)})
    payload: dict[str, Any] = {"contents": contents}
    if system:
        payload["systemInstruction"] = {"parts": [{"text": system}]}
    params = {"key": config.apiKey} if config.apiKey else None
    response = _request("POST", url, params=params, json=payload)
    if response.status_code >= 400:
        raise _upstream_error(response.status_code, response.text)
    data = response.json()
    try:
        return "".join(
            part.get("text", "")
            for candidate in data.get("candidates", [])
            for part in candidate.get("content", {}).get("parts", [])
        )
    except (TypeError, AttributeError):
        raise HTTPException(status_code=502, detail="模型返回格式无法解析") from None


# --------------------------------------------------------------------------- #
# 流式对话（SSE）：上游按协议逐段输出，后端实时转发给浏览器
# --------------------------------------------------------------------------- #

def _sse_json(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _iter_sse_lines(response: httpx2.Response) -> Iterator[str]:
    """逐行读取标准 SSE 的 data: 行。"""
    for raw in response.iter_lines():
        line = raw.strip()
        if not line or line.startswith(":"):
            continue
        if line.startswith("data:"):
            yield line[5:].strip()


def _check_stream_response(response: httpx2.Response) -> None:
    if response.status_code >= 400:
        raise RuntimeError(_upstream_error(response.status_code, response.text).detail)


def _iter_openai_stream(
    config: AiProviderConfig, messages: list[dict[str, Any]]
) -> Iterator[str]:
    base = (config.apiBaseUrl or "").strip().rstrip("/")
    if not base:
        raise HTTPException(status_code=400, detail="模型管理未配置 API 地址")
    if not config.modelId:
        raise HTTPException(status_code=400, detail="模型管理未配置模型 ID")
    url = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if config.apiKey:
        headers["Authorization"] = f"Bearer {config.apiKey}"
    payload = {
        "model": config.modelId,
        "messages": [
            {"role": m["role"], "content": _openai_content(m)} for m in messages
        ],
        "stream": True,
    }
    with _no_proxy_client().stream("POST", url, headers=headers, json=payload) as response:
        _check_stream_response(response)
        ctype = response.headers.get("content-type", "")
        if "text/event-stream" not in ctype and "application/x-ndjson" not in ctype:
            # 上游不支持 SSE（或返回普通 JSON）：一次性返回完整内容，保证前端仍可流式消费。
            # httpx2 的 streaming 响应须先 read() 再解析，直接 .json() 会抛流读取错误。
            data = json.loads(response.read())
            try:
                text = data["choices"][0]["message"]["content"] or ""
            except (KeyError, IndexError, TypeError):
                raise RuntimeError("模型返回格式无法解析") from None
            if text:
                yield text
            return
        for data in _iter_sse_lines(response):
            if data == "[DONE]":
                break
            try:
                obj = json.loads(data)
            except (ValueError, TypeError):
                continue
            if isinstance(obj, dict) and obj.get("error"):
                err = obj["error"]
                raise RuntimeError(
                    str(err.get("message") if isinstance(err, dict) else err)
                )
            try:
                choice = obj["choices"][0]
                delta = choice.get("delta") or {}
                text = delta.get("content")
                if text is None:
                    text = choice.get("text")
            except (KeyError, IndexError, TypeError, AttributeError):
                continue
            if text:
                yield text


def _iter_anthropic_stream(
    config: AiProviderConfig, messages: list[dict[str, Any]]
) -> Iterator[str]:
    base = (config.apiBaseUrl or "").strip().rstrip("/")
    if not base:
        base = "https://api.anthropic.com/v1"
    if not config.modelId:
        raise HTTPException(status_code=400, detail="模型管理未配置模型 ID")
    if base.endswith("/messages"):
        url = base
    elif base.endswith("/v1"):
        url = f"{base}/messages"
    else:
        url = f"{base}/v1/messages"
    system = "\n".join(m["content"] for m in messages if m["role"] == "system")
    chat = [m for m in messages if m["role"] != "system"]
    headers = {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
    }
    if config.apiKey:
        headers["Authorization"] = f"Bearer {config.apiKey}"
    payload: dict[str, Any] = {
        "model": config.modelId,
        "messages": [
            {"role": m["role"], "content": _anthropic_content(m)} for m in chat
        ],
        "max_tokens": 4096,
        "stream": True,
    }
    if system:
        payload["system"] = system
    with _no_proxy_client().stream("POST", url, headers=headers, json=payload) as response:
        _check_stream_response(response)
        ctype = response.headers.get("content-type", "")
        if "text/event-stream" not in ctype:
            data = response.json()
            text = "".join(
                block.get("text", "")
                for block in data.get("content", [])
                if block.get("type") == "text"
            )
            if text:
                yield text
            return
        for data in _iter_sse_lines(response):
            try:
                obj = json.loads(data)
            except (ValueError, TypeError):
                continue
            kind = obj.get("type")
            if kind == "error":
                err = obj.get("error") or {}
                raise RuntimeError(str(err.get("message") if isinstance(err, dict) else err))
            if kind == "content_block_delta":
                delta = obj.get("delta") or {}
                if delta.get("type") == "text_delta" and delta.get("text"):
                    yield delta["text"]
            elif kind == "message_delta":
                # 部分网关在 message_delta 中附带尾部文本
                delta = obj.get("delta") or {}
                if delta.get("text"):
                    yield delta["text"]


def _iter_gemini_stream(
    config: AiProviderConfig, messages: list[dict[str, Any]]
) -> Iterator[str]:
    base = (config.apiBaseUrl or "").strip().rstrip("/")
    if not base:
        base = "https://generativelanguage.googleapis.com/v1beta"
    if not config.modelId:
        raise HTTPException(status_code=400, detail="模型管理未配置模型 ID")
    model = config.modelId
    if "/models/" in base:
        url = f"{base}:streamGenerateContent?alt=sse"
    else:
        url = f"{base}/models/{model}:streamGenerateContent?alt=sse"
    system = "\n".join(m["content"] for m in messages if m["role"] == "system")
    contents = []
    for m in messages:
        if m["role"] == "system":
            continue
        role = "model" if m["role"] == "assistant" else "user"
        contents.append({"role": role, "parts": _gemini_parts(m)})
    payload: dict[str, Any] = {"contents": contents}
    if system:
        payload["systemInstruction"] = {"parts": [{"text": system}]}
    params = {"key": config.apiKey} if config.apiKey else None
    with _no_proxy_client().stream("POST", url, params=params, json=payload) as response:
        _check_stream_response(response)
        ctype = response.headers.get("content-type", "")
        if "text/event-stream" not in ctype:
            data = response.json()
            text = "".join(
                part.get("text", "")
                for candidate in data.get("candidates", [])
                for part in candidate.get("content", {}).get("parts", [])
            )
            if text:
                yield text
            return
        for data in _iter_sse_lines(response):
            try:
                obj = json.loads(data)
            except (ValueError, TypeError):
                continue
            if obj.get("error"):
                raise RuntimeError(str(obj["error"].get("message") or obj["error"]))
            text = "".join(
                part.get("text", "")
                for candidate in obj.get("candidates", [])
                for part in candidate.get("content", {}).get("parts", [])
            )
            if text:
                yield text


def _iter_reply_stream(
    config: AiProviderConfig, messages: list[dict[str, Any]]
) -> Iterator[str]:
    protocol = (config.protocol or "openai-chat").strip().lower()
    if protocol in ("openai-chat", "openai", "chat"):
        return _iter_openai_stream(config, messages)
    if protocol == "anthropic":
        return _iter_anthropic_stream(config, messages)
    if protocol in ("gemini", "google-gemini"):
        return _iter_gemini_stream(config, messages)
    raise HTTPException(status_code=400, detail=f"不支持的 API 协议：{config.protocol}")


class AiModelItem(BaseModel):
    id: str
    name: str = ""


class AiModelsResponse(BaseModel):
    models: list[AiModelItem]


def _api_root(base: str) -> str:
    """Derive the API root from a chat/completions-style base URL."""
    root = (base or "").strip().rstrip("/")
    for suffix in ("/chat/completions", "/messages", ":generateContent", "/generateContent"):
        if root.endswith(suffix):
            root = root[: -len(suffix)]
            break
    return root.rstrip("/")


def _list_models(config: AiProviderConfig) -> list[AiModelItem]:
    protocol = (config.protocol or "openai-chat").strip().lower()
    root = _api_root(config.apiBaseUrl)
    if not root:
        raise HTTPException(status_code=400, detail="模型管理未配置 API 地址")

    if protocol in ("openai-chat", "openai", "chat"):
        headers = {}
        if config.apiKey:
            headers["Authorization"] = f"Bearer {config.apiKey}"
        url = f"{root}/models"
        response = _request("GET", url, headers=headers)
        if response.status_code >= 400:
            raise _upstream_error(response.status_code, response.text)
        try:
            items = response.json().get("data", [])
            return [
                AiModelItem(id=str(m["id"]), name=str(m.get("id", "")))
                for m in items
                if isinstance(m, dict) and m.get("id")
            ]
        except (TypeError, AttributeError, KeyError):
            raise HTTPException(status_code=502, detail="模型列表返回格式无法解析") from None

    if protocol == "anthropic":
        headers = {"anthropic-version": "2023-06-01"}
        if config.apiKey:
            headers["x-api-key"] = config.apiKey
            # 主流网关（one-api/new-api 等）只认 Authorization: Bearer，官方
            # Anthropic 只认 x-api-key；两者同时携带以兼容两类实现。
            headers["Authorization"] = f"Bearer {config.apiKey}"
        if not root.endswith("/v1"):
            # Anthropic 标准模型列表路径是 /v1/models；用户常只填裸域名
            # （如 http://ai-gateway.example.cn），此处自动补全 /v1 前缀。
            root = f"{root}/v1"
        url = f"{root}/models"
        response = _request("GET", url, headers=headers)
        if response.status_code >= 400:
            raise _upstream_error(response.status_code, response.text)
        try:
            items = response.json().get("data", [])
            return [
                AiModelItem(id=str(m["id"]), name=str(m.get("display_name") or m.get("id", "")))
                for m in items
                if isinstance(m, dict) and m.get("id")
            ]
        except (TypeError, AttributeError, KeyError):
            raise HTTPException(status_code=502, detail="模型列表返回格式无法解析") from None

    if protocol in ("gemini", "google-gemini"):
        url = f"{root}/models"
        params = {"key": config.apiKey} if config.apiKey else None
        response = _request("GET", url, params=params)
        if response.status_code >= 400:
            raise _upstream_error(response.status_code, response.text)
        try:
            items = response.json().get("models", [])
            result = []
            for m in items:
                if not isinstance(m, dict) or not m.get("name"):
                    continue
                mid = str(m["name"]).split("/")[-1]
                result.append(AiModelItem(id=mid, name=str(m.get("displayName") or mid)))
            return result
        except (TypeError, AttributeError):
            raise HTTPException(status_code=502, detail="模型列表返回格式无法解析") from None

    raise HTTPException(status_code=400, detail=f"不支持的 API 协议：{config.protocol}")


@router.post("/ai/models", response_model=AiModelsResponse)
def ai_models(
    payload: AiProviderConfig,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
) -> AiModelsResponse:
    """Discover available models from the configured provider (OpenAI-compatible
    ``/models`` style endpoints).  Uses the same no-proxy client as chat so the
    request reaches the user's custom API directly."""
    return AiModelsResponse(models=_list_models(payload))


def _rank_with_model(
    config: AiProviderConfig, query: str, candidates: list[dict[str, Any]]
) -> list[int]:
    """Use the configured LLM to select the most relevant reference IDs.

    The model may decide **none** are relevant — an explicit ``[]`` is
    respected so an unrelated query does not inject references. Fallback to
    the top RRF candidates happens only when the model call itself fails or
    the reply cannot be parsed.
    """
    allowed = {int(item["id"]) for item in candidates}
    catalog = "\n".join(
        f"- [{item['id']}] {item['title']}：{(item.get('summary') or '')[:180]}"
        for item in candidates
    )
    prompt = (
        "你是参考内容筛选器。从下列历史参考中选出与用户当前需求真正相关的条目，最多 5 条；"
        "宁可少选也不要选入仅沾边的条目。只输出 JSON 数组（数字 ID），不要输出其他文字；"
        "若无相关条目输出 []。\n\n"
        f"候选：\n{catalog}\n\n用户当前需求：\n{query[:2000]}"
    )
    try:
        reply = "".join(
            _iter_reply_stream(config, [{"role": "user", "content": prompt}])
        )[:2000]
        # 提取首个 JSON 数组（容忍 ```json 围栏与前后缀文字）；解析成功即尊重结果，包括 []。
        match = re.search(r"\[[^\[\]]*\]", reply.replace("```", ""))
        if match is None:
            raise ValueError("模型回复中未找到 JSON 数组")
        picked = [int(n) for n in re.findall(r"\d+", match.group(0))]
        return [n for n in dict.fromkeys(picked) if n in allowed][:5]
    except Exception:
        pass
    return [int(item["id"]) for item in candidates[:5]]


def _build_messages(
    payload: AiChatRequest, user: dict[str, Any]
) -> tuple[AiProviderConfig, list[dict[str, Any]], list[int], list[dict[str, Any]]]:
    """Assemble chat messages, injecting selected / default / auto-recalled references.

    Also returns the source details of every injected reference (title /
    language / source notebook / cell index) so responses can label recalled
    content with its origin.
    """
    config = payload.provider
    messages = [
        {"role": m.role, "content": m.content, "images": m.images}
        for m in payload.messages
    ]
    ref_ids: list[int] = list(payload.referenceIds)
    with connect() as conn:
        defaults = conn.execute(
            "SELECT id FROM model_references WHERE owner_id = ? AND is_default = 1 "
            "AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 20",
            (user["id"],),
        ).fetchall()
        ref_ids.extend(int(row["id"]) for row in defaults)
        if payload.autoRecall:
            last_user = next(
                (m.content for m in reversed(payload.messages) if m.role == "user"), ""
            )
            query = (last_user or payload.currentCode or "").strip()
            if query:
                candidates = recall_candidates(conn, user["id"], query, top_n=12)
                if candidates:
                    placeholders = ",".join("?" for _ in candidates)
                    rows = conn.execute(
                        f"SELECT id, title, summary FROM model_references "
                        f"WHERE id IN ({placeholders}) AND owner_id = ? AND deleted_at IS NULL",
                        (*candidates, user["id"]),
                    ).fetchall()
                    by_id = {row["id"]: dict(row) for row in rows}
                    items = [by_id[i] for i in candidates if i in by_id]
                    ref_ids.extend(_rank_with_model(config, query, items))
        prompt = _system_prompt(payload.language, payload.currentCode)
        extra, used, reference_details = load_reference_context(conn, user["id"], ref_ids)
        messages.insert(0, {"role": "system", "content": prompt + extra})
    return config, messages, used, reference_details


@router.post("/ai/chat", response_model=AiChatResponse)
def ai_chat(
    payload: AiChatRequest,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
) -> AiChatResponse:
    config, messages, used_refs, reference_details = _build_messages(payload, user)
    protocol = (config.protocol or "openai-chat").strip().lower()
    if protocol not in ("openai-chat", "openai", "chat", "anthropic", "gemini", "google-gemini"):
        raise HTTPException(status_code=400, detail=f"不支持的 API 协议：{config.protocol}")
    if payload.agenticRecall:
        # Agentic 模式：模型自主多轮检索，done 事件携带最终回复与参考来源。
        final = None
        for event, data in _agentic_reply_events(
            config, messages, user["id"], used_refs, reference_details,
            include_dictionary=payload.dictionaryKnowledge,
        ):
            if event == "done":
                final = data
        code, code_language = _extract_code(final["reply"])
        return AiChatResponse(
            reply=final["reply"],
            code=code,
            codeLanguage=code_language,
            model=config.modelId,
            usedReferences=final["usedReferences"],
            referenceDetails=final["referenceDetails"],
            agentSteps=final.get("agentSteps", []),
        )
    if protocol in ("openai-chat", "openai", "chat"):
        reply = _openai_chat(config, messages)
    elif protocol == "anthropic":
        reply = _anthropic(config, messages)
    else:
        reply = _gemini(config, messages)
    code, code_language = _extract_code(reply)
    return AiChatResponse(
        reply=reply, code=code, codeLanguage=code_language,
        model=config.modelId, usedReferences=used_refs,
        referenceDetails=reference_details,
    )


@router.post("/ai/chat/stream")
def ai_chat_stream(
    payload: AiChatRequest,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
) -> StreamingResponse:
    """流式返回模型回复：实时下发 delta 事件，结束时下发 done（含解析出的代码块）。"""
    config, messages, used_refs, reference_details = _build_messages(payload, user)
    # 先做配置校验，参数错误直接返回 400，不建立 SSE 连接。
    protocol = (config.protocol or "openai-chat").strip().lower()
    if protocol not in ("openai-chat", "openai", "chat", "anthropic", "gemini", "google-gemini"):
        raise HTTPException(status_code=400, detail=f"不支持的 API 协议：{config.protocol}")
    if not (config.apiBaseUrl or "").strip() and protocol != "anthropic" and not protocol.startswith("gemini"):
        raise HTTPException(status_code=400, detail="模型管理未配置 API 地址")
    if not config.modelId:
        raise HTTPException(status_code=400, detail="模型管理未配置模型 ID")

    def generate() -> Iterator[str]:
        if payload.agenticRecall:
            try:
                for event, data in _agentic_reply_events(
                    config, messages, user["id"], used_refs, reference_details,
                    include_dictionary=payload.dictionaryKnowledge,
                ):
                    yield _sse_json(event, data)
            except HTTPException as exc:
                yield _sse_json("error", {"message": str(exc.detail)})
            except Exception as exc:
                yield _sse_json("error", {"message": str(exc) or exc.__class__.__name__})
            return
        parts: list[str] = []
        try:
            for delta in _iter_reply_stream(config, messages):
                if not delta:
                    continue
                parts.append(delta)
                yield _sse_json("delta", {"text": delta})
        except HTTPException as exc:
            yield _sse_json("error", {"message": str(exc.detail)})
            return
        except httpx2.HTTPError as exc:
            yield _sse_json(
                "error",
                {
                    "message": (
                        f"无法连接模型 API：{exc}；"
                        "请确认地址正确、服务已启动，且该地址可被服务端直接访问"
                    )
                },
            )
            return
        except Exception as exc:
            yield _sse_json("error", {"message": str(exc) or exc.__class__.__name__})
            return
        reply = "".join(parts)
        code, code_language = _extract_code(reply)
        yield _sse_json(
            "done",
            {
                "reply": reply,
                "code": code,
                "codeLanguage": code_language,
                "model": config.modelId,
                "usedReferences": used_refs,
                "referenceDetails": reference_details,
            },
        )

    return StreamingResponse(
        generate(),
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )
