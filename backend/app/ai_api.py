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
from typing import Any

import httpx2
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator

from .api import require

router = APIRouter()

ANALYSIS_PERMISSION = "menu:workspace.analysis"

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


class AiChatResponse(BaseModel):
    reply: str
    code: str = ""
    """回复中提取出的代码块内容。"""
    codeLanguage: str = ""
    """代码块的围栏语言标签（如 python/sql），无标签时为空。"""
    model: str = ""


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


@router.post("/ai/chat", response_model=AiChatResponse)
def ai_chat(
    payload: AiChatRequest,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
) -> AiChatResponse:
    config = payload.provider
    messages = [
        {"role": m.role, "content": m.content, "images": m.images}
        for m in payload.messages
    ]
    messages.insert(
        0,
        {"role": "system", "content": _system_prompt(payload.language, payload.currentCode)},
    )
    protocol = (config.protocol or "openai-chat").strip().lower()
    if protocol in ("openai-chat", "openai", "chat"):
        reply = _openai_chat(config, messages)
    elif protocol == "anthropic":
        reply = _anthropic(config, messages)
    elif protocol in ("gemini", "google-gemini"):
        reply = _gemini(config, messages)
    else:
        raise HTTPException(status_code=400, detail=f"不支持的 API 协议：{config.protocol}")
    code, code_language = _extract_code(reply)
    return AiChatResponse(
        reply=reply, code=code, codeLanguage=code_language, model=config.modelId
    )
