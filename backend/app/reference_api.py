"""Model reference snippets saved from analysis notebook cells.

Routes are mounted at the end of ``api.py``; this router intentionally has no
``/api`` prefix.  Static paths (``/references/meta``, ``/references/recall``)
are declared before ``/references/{id}`` so FastAPI does not match them as an
integer path parameter.
"""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

from .api import require
from .db import connect, now_iso
from .embedding import EMBEDDING_MODEL_ID, availability_reason, embed, is_available, rank_by_query

router = APIRouter()

VIEW_PERM = "action:aiReferences:view"
CREATE_PERM = "action:aiReferences:create"
EDIT_PERM = "action:aiReferences:edit"
DELETE_PERM = "action:aiReferences:delete"

MAX_SOURCE_CHARS = 20_000
MAX_OUTPUT_CHARS = 20_000
MAX_TITLE_CHARS = 120
MAX_CONTEXT_CHARS = 24_000
MAX_ITEM_CHARS = 12_000
# 连续 N 次未被采纳即提示复核（采纳反馈闭环 P-01）。
REVIEW_REJECT_STREAK = 3

_SQL_TABLE_RE = re.compile(
    r"\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+([A-Za-z_][\w.]*)", re.IGNORECASE
)
_IMPORT_RE = re.compile(r"\b(?:import|from)\s+([A-Za-z_][\w.]*)")
_IDENT_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]{2,}")
_CN_RE = re.compile(r"[\u4e00-\u9fff]{2,8}")


class ReferencePayload(BaseModel):
    title: str = Field(default="", max_length=MAX_TITLE_CHARS)
    category: str = Field(default="", max_length=60)
    language: str = Field(default="python", max_length=20)
    contentMode: str = Field(default="source_output", pattern="^(source|output|source_output)$")
    sourceText: str = Field(default="", max_length=MAX_SOURCE_CHARS)
    outputText: str = Field(default="", max_length=MAX_OUTPUT_CHARS)
    summary: str = Field(default="", max_length=500)
    metadata: dict[str, Any] = Field(default_factory=dict)
    sourceNotebookId: int | None = None
    sourceCellId: str = Field(default="", max_length=80)
    isDefault: bool = False

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        return value.strip()[:MAX_TITLE_CHARS]


class ReferenceUpdatePayload(BaseModel):
    title: str | None = Field(default=None, max_length=MAX_TITLE_CHARS)
    category: str | None = Field(default=None, max_length=60)
    language: str | None = Field(default=None, max_length=20)
    contentMode: str | None = Field(default=None, pattern="^(source|output|source_output)$")
    sourceText: str | None = Field(default=None, max_length=MAX_SOURCE_CHARS)
    outputText: str | None = Field(default=None, max_length=MAX_OUTPUT_CHARS)
    summary: str | None = Field(default=None, max_length=500)
    metadata: dict[str, Any] | None = None
    isDefault: bool | None = None


class RecallPayload(BaseModel):
    query: str = Field(default="", max_length=4_000)
    topN: int = Field(default=12, ge=1, le=40)


def feedback_stats(conn: sqlite3.Connection, owner_id: int) -> dict[int, dict[str, Any]]:
    """Aggregate adoption feedback per reference owned by the user.

    ``needsReview`` is set when the latest consecutive rejections reach
    ``REVIEW_REJECT_STREAK`` or at least 2/3 of >=3 uses were rejected.
    """
    rows = conn.execute(
        "SELECT f.reference_id, f.status, f.updated_at, f.id "
        "FROM reference_feedback f "
        "JOIN model_references r ON r.id = f.reference_id "
        "AND r.owner_id = ? AND r.deleted_at IS NULL "
        "WHERE f.user_id = ? ORDER BY f.reference_id, f.id",
        (owner_id, owner_id),
    ).fetchall()
    grouped: dict[int, list[sqlite3.Row]] = {}
    for row in rows:
        grouped.setdefault(int(row["reference_id"]), []).append(row)
    result: dict[int, dict[str, Any]] = {}
    for ref_id, events in grouped.items():
        adopted = sum(1 for e in events if e["status"] == "adopted")
        rejected = len(events) - adopted
        streak = 0
        for event in reversed(events):
            if event["status"] == "rejected":
                streak += 1
            else:
                break
        total = len(events)
        needs_review = streak >= REVIEW_REJECT_STREAK or (
            total >= 3 and rejected >= 2 and rejected / total >= 0.67
        )
        result[ref_id] = {
            "adopted": adopted,
            "rejected": rejected,
            "total": total,
            "adoptionRate": round(adopted / total, 2) if total else 0.0,
            "rejectedStreak": streak,
            "needsReview": needs_review,
            "lastFeedbackAt": events[-1]["updated_at"],
        }
    return result


def apply_feedback_boost(
    scores: dict[int, float], stats: dict[int, dict[str, Any]]
) -> None:
    """Nudge reciprocal-rank recall scores using adoption signals (in place)."""
    for ref_id in scores:
        item = stats.get(ref_id)
        if not item:
            continue
        signal = (item["adopted"] - 1.5 * item["rejected"]) / (item["total"] + 2)
        scores[ref_id] += 0.012 * max(-1.0, min(1.0, signal))


def public_reference(
    row: sqlite3.Row, stats: dict[int, dict[str, Any]] | None = None
) -> dict[str, Any]:
    try:
        metadata = json.loads(row["metadata_json"] or "{}")
    except (TypeError, ValueError):
        metadata = {}
    item = (stats or {}).get(int(row["id"]), {})
    return {
        "id": row["id"],
        "title": row["title"],
        "category": row["category"],
        "language": row["language"],
        "contentMode": row["content_mode"],
        "sourceText": row["source_text"],
        "outputText": row["output_text"],
        "summary": row["summary"],
        "metadata": metadata,
        "sourceNotebookId": row["source_notebook_id"],
        "sourceCellId": row["source_cell_id"],
        "isDefault": bool(row["is_default"]),
        "embeddingReady": bool(row["embedding_model"] == EMBEDDING_MODEL_ID and row["embedding"]),
        "adoptedCount": item.get("adopted", 0),
        "rejectedCount": item.get("rejected", 0),
        "adoptionRate": item.get("adoptionRate", 0.0),
        "needsReview": item.get("needsReview", False),
        "lastFeedbackAt": item.get("lastFeedbackAt"),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def extract_metadata(source_text: str, output_text: str, language: str) -> dict[str, Any]:
    """Extract lightweight structured hints for keyword recall and filtering."""
    combined = f"{source_text}\n{output_text}"
    tables = sorted({m.upper() for m in _SQL_TABLE_RE.findall(combined)})[:30]
    imports = sorted({m for m in _IMPORT_RE.findall(source_text)})[:30]
    idents = sorted({m for m in _IDENT_RE.findall(combined) if m.lower() not in {"select", "from", "where", "group", "order", "limit"}})[:40]
    cn_terms = list(dict.fromkeys(_CN_RE.findall(combined)))[:30]
    return {
        "language": language,
        "tables": tables,
        "imports": imports,
        "identifiers": idents,
        "terms": cn_terms,
    }


def build_summary(title: str, source_text: str, output_text: str, language: str) -> str:
    """生成列表展示摘要：仅含语言、标题与输出概览，不展示源码。

    源码保留在 ``source_text`` 中用于 FTS5 / 向量召回与对话上下文，
    但不在参考内容列表卡片里露出代码片段；查看源码请进入详情或存入预览。
    """
    lang_label = {"sql": "SQL", "python": "Python", "markdown": "Markdown", "media": "媒体"}.get(
        language, language
    )
    first_out = " ".join(output_text.strip().splitlines()[:2])[:100]
    parts = [f"[{lang_label}] {title}"]
    if first_out:
        parts.append(f"输出：{first_out}")
    return "；".join(parts)[:480]


def _metadata_text(metadata: dict[str, Any]) -> str:
    return " ".join(
        str(item)
        for key in ("language", "tables", "imports", "identifiers", "terms")
        for item in (metadata.get(key) or [])
    )[:4000]


def sync_fts(conn: sqlite3.Connection, ref_id: int, row: sqlite3.Row) -> None:
    conn.execute("DELETE FROM model_references_fts WHERE reference_id = ?", (ref_id,))
    try:
        metadata = json.loads(row["metadata_json"] or "{}")
    except (TypeError, ValueError):
        metadata = {}
    conn.execute(
        "INSERT INTO model_references_fts "
        "(reference_id, title, summary, source_text, output_text, metadata_text) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (
            ref_id,
            row["title"] or "",
            row["summary"] or "",
            row["source_text"] or "",
            row["output_text"] or "",
            _metadata_text(metadata),
        ),
    )


def _embedding_text(row: sqlite3.Row) -> str:
    return "\n".join(
        part for part in (row["title"], row["summary"], row["source_text"][:4000], row["output_text"][:2500]) if part
    )[:8000]


def index_embedding(conn: sqlite3.Connection, row: sqlite3.Row) -> None:
    """Compute and store the local vector when available; never fail the write."""
    if not is_available():
        return  # keep existing vectors intact when optional runtime is missing
    blobs = embed([_embedding_text(row)])
    if not blobs:
        return
    conn.execute(
        "UPDATE model_references SET embedding = ?, embedding_model = ? WHERE id = ?",
        (blobs[0], EMBEDDING_MODEL_ID, row["id"]),
    )


def _fts_candidates(conn: sqlite3.Connection, owner_id: int, query: str, top_n: int) -> list[int]:
    cleaned = re.sub(r"[\s'\"`*,:;()\[\]{}<>]+", " ", query or "").strip()
    if len(cleaned) < 3:
        return []
    phrase = '"' + cleaned[:200].replace('"', '""') + '"'
    try:
        rows = conn.execute(
            "SELECT f.reference_id FROM model_references_fts f "
            "JOIN model_references r ON r.id = f.reference_id "
            "WHERE model_references_fts MATCH ? AND r.owner_id = ? AND r.deleted_at IS NULL "
            "LIMIT ?",
            (phrase, owner_id, top_n),
        ).fetchall()
        return [int(row["reference_id"]) for row in rows]
    except sqlite3.OperationalError:
        return []


def recall_candidates(
    conn: sqlite3.Connection, owner_id: int, query: str, top_n: int = 12
) -> list[int]:
    """Hybrid semantic + keyword candidate recall, ordered by reciprocal rank.

    The vector path drops candidates below ``RECALL_MIN_SIMILARITY`` so a small
    library does not recall everything for any query; FTS trigram hits are kept
    as-is (an explicit keyword hit is a strong relevance signal).
    """
    rows = conn.execute(
        "SELECT id, embedding FROM model_references "
        "WHERE owner_id = ? AND deleted_at IS NULL AND embedding IS NOT NULL "
        "ORDER BY id",
        (owner_id,),
    ).fetchall()
    vector_ids = [
        ref_id
        for ref_id, _score in rank_by_query(
            query, [(r["id"], r["embedding"]) for r in rows], top_n
        )
    ]
    keyword_ids = _fts_candidates(conn, owner_id, query, top_n)
    scores: dict[int, float] = {}
    for rank, ref_id in enumerate(vector_ids):
        scores[ref_id] = scores.get(ref_id, 0.0) + 1.0 / (rank + 60)
    for rank, ref_id in enumerate(keyword_ids):
        scores[ref_id] = scores.get(ref_id, 0.0) + 1.0 / (rank + 60)
    apply_feedback_boost(scores, feedback_stats(conn, owner_id))
    return [ref_id for ref_id, _ in sorted(scores.items(), key=lambda item: item[1], reverse=True)[:top_n]]


def load_reference_context(
    conn: sqlite3.Connection,
    owner_id: int,
    ids: list[int],
    max_chars: int = MAX_CONTEXT_CHARS,
    per_item: int = MAX_ITEM_CHARS,
    include_intro: bool = True,
) -> tuple[str, list[int], list[dict[str, Any]]]:
    """Verify ownership and build the system-prompt block from selected IDs.

    Returns ``(prompt, used_ids, details)`` — ``details`` carries each used
    reference's source (title / language / source notebook / cell index) so
    the UI can label recalled content with its origin. ``include_intro=False``
    returns the bare reference blocks (used by the Agentic search tool).
    """
    if not ids:
        return "", [], []
    wanted = list(dict.fromkeys(int(i) for i in ids if int(i) > 0))[:20]
    placeholders = ",".join("?" for _ in wanted)
    rows = conn.execute(
        f"SELECT r.*, n.name AS source_notebook_name "
        f"FROM model_references r "
        f"LEFT JOIN analysis_notebooks n ON n.id = r.source_notebook_id "
        f"WHERE r.id IN ({placeholders}) "
        f"AND r.owner_id = ? AND r.deleted_at IS NULL",
        (*wanted, owner_id),
    ).fetchall()
    by_id = {row["id"]: row for row in rows}

    def _cell_label(row: Any) -> str:
        """「第 N 个单元」label resolved from the source notebook's cells JSON."""
        if not row["source_notebook_id"] or not row["source_cell_id"]:
            return ""
        notebook = conn.execute(
            "SELECT cells FROM analysis_notebooks WHERE id = ?",
            (row["source_notebook_id"],),
        ).fetchone()
        if notebook is None:
            return ""
        try:
            cells = json.loads(notebook["cells"] or "[]")
        except (ValueError, TypeError):
            return ""
        if not isinstance(cells, list):
            return ""
        for index, cell in enumerate(cells):
            if isinstance(cell, dict) and cell.get("id") == row["source_cell_id"]:
                return f"第 {index + 1} 个单元"
        return ""

    blocks: list[str] = []
    used: list[int] = []
    details: list[dict[str, Any]] = []
    total = 0
    for ref_id in wanted:
        row = by_id.get(ref_id)
        if row is None:
            continue
        lang = "SQL" if row["language"] == "sql" else ("Python" if row["language"] == "python" else row["language"])
        cell_label = _cell_label(row)
        source_label = (
            f"来源笔记「{row['source_notebook_name']}」{cell_label}"
            if row["source_notebook_name"] or cell_label
            else ""
        )
        header = f"### [参考 {ref_id}] {row['title']}（{lang}）"
        if source_label:
            header += f" —— {source_label}"
        fence = "sql" if row["language"] == "sql" else ("python" if row["language"] == "python" else "")
        pieces = [header]
        if row["source_text"]:
            if fence:
                pieces.append(f"```{fence}\n{row['source_text'][:per_item]}\n```")
            else:
                # markdown / 文本类参考：不加代码围栏，直接以 Markdown 原文注入，
                # 模型引用时才会以 Markdown 呈现而不是代码块。
                pieces.append(row["source_text"][:per_item])
        if row["output_text"]:
            pieces.append(f"--- 输出 ---\n```\n{row['output_text'][:per_item]}\n```")
        block = "\n".join(pieces)
        if total + len(block) > max_chars:
            remaining = max_chars - total
            if remaining < 120:
                break
            block = block[:remaining] + "\n…（参考内容超出上下文预算，已截断）"
        blocks.append(block)
        used.append(ref_id)
        details.append(
            {
                "id": row["id"],
                "title": row["title"],
                "language": row["language"],
                "notebookName": row["source_notebook_name"] or "",
                "notebookId": row["source_notebook_id"],
                "cellId": row["source_cell_id"] or "",
                "cellIndex": (
                    int(cell_label.split()[1]) if cell_label.startswith("第 ") else None
                ),
            }
        )
        total += len(block)
        if total >= max_chars:
            break
    if not blocks:
        return "", [], []
    body = "\n\n".join(blocks)
    prompt = (
        (
            "\n\n## 历史参考内容（此前存入的笔记单元格）\n"
            "以下内容来自用户历史笔记，可作为本次任务的代码写法、指标口径与表名字段参考；"
            "请结合当前需求判断适用性，不要照搬与当前任务无关的逻辑。\n"
            "markdown / 文本类参考内容以 Markdown 原文直接给出：在解读或回答中引用它们时，"
            "请直接使用其 Markdown 原文（不要包进代码围栏），并在对应内容处标注来源"
            "（参考标题与来源笔记）。\n\n"
        )
        if include_intro
        else ""
    ) + body
    return prompt, used, details


def _get_owned(conn: sqlite3.Connection, ref_id: int, owner_id: int) -> sqlite3.Row:
    row = conn.execute(
        "SELECT * FROM model_references WHERE id = ? AND owner_id = ? AND deleted_at IS NULL",
        (ref_id, owner_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="参考内容不存在")
    return row


@router.get("/references/meta")
def get_reference_meta(user: dict[str, Any] = Depends(require(VIEW_PERM))):
    with connect() as conn:
        rows = conn.execute(
            "SELECT category, COUNT(*) AS cnt FROM model_references "
            "WHERE owner_id = ? AND deleted_at IS NULL GROUP BY category ORDER BY category",
            (user["id"],),
        ).fetchall()
        total = conn.execute(
            "SELECT COUNT(*) FROM model_references WHERE owner_id = ? AND deleted_at IS NULL",
            (user["id"],),
        ).fetchone()[0]
        stats = feedback_stats(conn, user["id"])
        return {
            "total": total,
            "categories": [{"name": r["category"] or "未分类", "count": r["cnt"]} for r in rows],
            "embeddingAvailable": is_available(),
            "embeddingModel": EMBEDDING_MODEL_ID,
            "embeddingUnavailableReason": availability_reason(),
            "feedbackSummary": {
                "totalFeedback": sum(item["total"] for item in stats.values()),
                "needsReviewCount": sum(1 for item in stats.values() if item["needsReview"]),
                "reviewThreshold": REVIEW_REJECT_STREAK,
            },
        }


@router.post("/references/recall")
def recall_references(
    payload: RecallPayload,
    user: dict[str, Any] = Depends(require(VIEW_PERM)),
):
    with connect() as conn:
        ids = recall_candidates(conn, user["id"], payload.query, payload.topN)
        rows = []
        if ids:
            placeholders = ",".join("?" for _ in ids)
            found = conn.execute(
                f"SELECT * FROM model_references WHERE id IN ({placeholders}) "
                "AND owner_id = ? AND deleted_at IS NULL",
                (*ids, user["id"]),
            ).fetchall()
            by_id = {r["id"]: r for r in found}
            stats = feedback_stats(conn, user["id"])
            rows = [public_reference(by_id[i], stats) for i in ids if i in by_id]
        return {"items": rows}


@router.get("/references")
def list_references(
    q: str = Query(default="", max_length=200),
    category: str = Query(default="", max_length=60),
    language: str = Query(default="", max_length=20),
    user: dict[str, Any] = Depends(require(VIEW_PERM)),
):
    clauses = ["owner_id = ?", "deleted_at IS NULL"]
    params: list[Any] = [user["id"]]
    if category:
        clauses.append("category = ?")
        params.append(category)
    if language:
        clauses.append("language = ?")
        params.append(language)
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(title LIKE ? OR summary LIKE ? OR source_text LIKE ? OR output_text LIKE ?)")
        params.extend([like, like, like, like])
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM model_references WHERE " + " AND ".join(clauses) + " ORDER BY is_default DESC, updated_at DESC, id DESC",
            params,
        ).fetchall()
        stats = feedback_stats(conn, user["id"])
        return {"items": [public_reference(r, stats) for r in rows]}


@router.post("/references", status_code=201)
def create_reference(
    payload: ReferencePayload,
    user: dict[str, Any] = Depends(require(CREATE_PERM)),
):
    content_mode = payload.contentMode
    source_text = payload.sourceText if content_mode in ("source", "source_output") else ""
    output_text = payload.outputText if content_mode in ("output", "source_output") else ""
    if not source_text.strip() and not output_text.strip():
        raise HTTPException(status_code=400, detail="参考内容不能为空")
    title = payload.title or (source_text.strip().splitlines() or ["未命名参考"])[0][:MAX_TITLE_CHARS]
    metadata = payload.metadata or extract_metadata(source_text, output_text, payload.language)
    summary = payload.summary or build_summary(title, source_text, output_text, payload.language)
    ts = now_iso()
    with connect() as conn:
        cursor = conn.execute(
            "INSERT INTO model_references (owner_id, title, category, language, content_mode, "
            "source_text, output_text, summary, metadata_json, source_notebook_id, source_cell_id, "
            "is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                user["id"], title, payload.category, payload.language, content_mode,
                source_text, output_text, summary, json.dumps(metadata, ensure_ascii=False),
                payload.sourceNotebookId, payload.sourceCellId, 1 if payload.isDefault else 0,
                ts, ts,
            ),
        )
        ref_id = int(cursor.lastrowid)
        row = _get_owned(conn, ref_id, user["id"])
        sync_fts(conn, ref_id, row)
        index_embedding(conn, row)
        conn.execute("UPDATE model_references SET updated_at = ? WHERE id = ?", (ts, ref_id))
        return public_reference(_get_owned(conn, ref_id, user["id"]))


@router.get("/references/{ref_id}/source")
def get_reference_source(ref_id: int, user: dict[str, Any] = Depends(require(VIEW_PERM))):
    """Resolve the source notebook's accessibility for the current user.

    Never leaks notebook content: only the title, owner name and whether a
    pending read-access request exists are returned when access is denied.
    """
    with connect() as conn:
        ref = _get_owned(conn, ref_id, user["id"])
        notebook_id = ref["source_notebook_id"]
        base: dict[str, Any] = {
            "notebookId": notebook_id,
            "notebookName": "",
            "ownerName": "",
            "permission": "",
            "pendingRequest": False,
        }
        if not notebook_id:
            return {"status": "none", **base}

        row = conn.execute(
            "SELECT n.id, n.owner_id, n.name, n.deleted_at, u.name AS owner_name, u.username AS owner_username "
            "FROM analysis_notebooks n LEFT JOIN users u ON u.id = n.owner_id WHERE n.id = ?",
            (notebook_id,),
        ).fetchone()
        if row is None:
            return {"status": "missing", **base}
        base["notebookName"] = row["name"] or ""
        base["ownerName"] = row["owner_name"] or row["owner_username"] or ""
        if row["deleted_at"] is not None:
            return {"status": "deleted", **base}
        if row["owner_id"] == user["id"]:
            return {"status": "accessible", **base, "permission": "owner"}
        share = conn.execute(
            "SELECT permission FROM analysis_notebook_shares "
            "WHERE notebook_id = ? AND user_id = ?",
            (notebook_id, user["id"]),
        ).fetchone()
        if share is not None:
            return {"status": "accessible", **base, "permission": share["permission"]}
        pending = conn.execute(
            "SELECT 1 FROM analysis_notebook_permission_requests "
            "WHERE notebook_id = ? AND user_id = ? AND permission = 'read' AND status = 'pending'",
            (notebook_id, user["id"]),
        ).fetchone()
        return {"status": "no_permission", **base, "pendingRequest": pending is not None}


@router.get("/references/{ref_id}")
def get_reference(ref_id: int, user: dict[str, Any] = Depends(require(VIEW_PERM))):
    with connect() as conn:
        return public_reference(
            _get_owned(conn, ref_id, user["id"]), feedback_stats(conn, user["id"])
        )


@router.put("/references/{ref_id}")
def update_reference(
    ref_id: int,
    payload: ReferenceUpdatePayload,
    user: dict[str, Any] = Depends(require(EDIT_PERM)),
):
    with connect() as conn:
        row = _get_owned(conn, ref_id, user["id"])
        data = {key: row[key] for key in row.keys()}
        updates = payload.model_dump(exclude_unset=True)
        field_map = {
            "title": "title", "category": "category", "language": "language",
            "contentMode": "content_mode", "sourceText": "source_text",
            "outputText": "output_text", "summary": "summary", "isDefault": "is_default",
        }
        for key, column in field_map.items():
            if key in updates and updates[key] is not None:
                data[column] = updates[key]
        if "metadata" in updates and updates["metadata"] is not None:
            data["metadata_json"] = json.dumps(updates["metadata"], ensure_ascii=False)
        if "is_default" in data:
            data["is_default"] = 1 if data["is_default"] else 0
        if not (data["source_text"] or "").strip() and not (data["output_text"] or "").strip():
            raise HTTPException(status_code=400, detail="参考内容不能为空")
        ts = now_iso()
        conn.execute(
            "UPDATE model_references SET title=?, category=?, language=?, content_mode=?, "
            "source_text=?, output_text=?, summary=?, metadata_json=?, is_default=?, updated_at=? "
            "WHERE id=?",
            (
                data["title"], data["category"], data["language"], data["content_mode"],
                data["source_text"], data["output_text"], data["summary"], data["metadata_json"],
                data["is_default"], ts, ref_id,
            ),
        )
        updated = _get_owned(conn, ref_id, user["id"])
        sync_fts(conn, ref_id, updated)
        index_embedding(conn, updated)
        return public_reference(_get_owned(conn, ref_id, user["id"]))


@router.post("/references/{ref_id}/default")
def toggle_default(
    ref_id: int,
    user: dict[str, Any] = Depends(require(EDIT_PERM)),
):
    with connect() as conn:
        row = _get_owned(conn, ref_id, user["id"])
        new_value = 0 if row["is_default"] else 1
        conn.execute(
            "UPDATE model_references SET is_default = ?, updated_at = ? WHERE id = ?",
            (new_value, now_iso(), ref_id),
        )
        return public_reference(_get_owned(conn, ref_id, user["id"]))


@router.delete("/references/{ref_id}")
def delete_reference(ref_id: int, user: dict[str, Any] = Depends(require(DELETE_PERM))):
    with connect() as conn:
        _get_owned(conn, ref_id, user["id"])
        conn.execute(
            "UPDATE model_references SET deleted_at = ?, updated_at = ? WHERE id = ?",
            (now_iso(), now_iso(), ref_id),
        )
        conn.execute("DELETE FROM model_references_fts WHERE reference_id = ?", (ref_id,))
        return {"ok": True}
