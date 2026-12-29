"""Notebook-scoped AI conversation persistence and reference adoption feedback.

Routes are mounted at the end of ``api.py``; this router intentionally has no
``/api`` prefix.  Sessions are private to (notebook, user) — even a notebook
owner does not see another user's conversation on a shared notebook.  API keys
are never persisted here; only the model identifier/label used for traceability.
"""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .api import require
from .db import connect, now_iso
from .notebook_api import _accessible_notebook
from .reference_api import REVIEW_REJECT_STREAK, feedback_stats

router = APIRouter()

ANALYSIS_PERMISSION = "menu:workspace.analysis"
MAX_SESSION_MESSAGES = 120
MAX_IMAGES = 4


class AiSessionMessagePayload(BaseModel):
    clientId: str = Field(min_length=1, max_length=100)
    role: str = Field(pattern="^(user|assistant|system)$")
    content: str = Field(default="", max_length=60_000)
    images: list[str] = Field(default_factory=list, max_length=MAX_IMAGES)
    modelId: str = Field(default="", max_length=200)
    modelLabel: str = Field(default="", max_length=200)
    usedReferences: list[int] = Field(default_factory=list, max_length=20)
    kind: str = Field(default="", max_length=20)
    executionStatus: str = Field(default="", max_length=20)
    feedback: str = Field(default="", max_length=20)


class AiSessionPayload(BaseModel):
    goal: str = Field(default="", max_length=2_000)
    planMode: bool = False
    modelId: str = Field(default="", max_length=200)
    modelLabel: str = Field(default="", max_length=200)
    providerKind: str = Field(default="", max_length=50)
    messages: list[AiSessionMessagePayload] = Field(
        default_factory=list, max_length=MAX_SESSION_MESSAGES
    )


class AiFeedbackPayload(BaseModel):
    notebookId: int
    clientId: str = Field(min_length=1, max_length=100)
    feedback: str = Field(pattern="^(adopted|rejected|cleared)$")
    source: str = Field(default="manual", pattern="^(manual|auto_exec)$")


def _load_json(value: str | None, fallback: Any) -> Any:
    try:
        return json.loads(value or "")
    except (TypeError, ValueError):
        return fallback


def _public_message(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "clientId": row["client_id"],
        "role": row["role"],
        "content": row["content"],
        "images": _load_json(row["images_json"], []),
        "modelId": row["model_id"],
        "modelLabel": row["model_label"],
        "usedReferences": _load_json(row["used_references_json"], []),
        "executionStatus": row["execution_status"],
        "feedback": row["feedback"],
        "feedbackAt": row["feedback_at"],
        "createdAt": row["created_at"],
    }


def _active_session(conn: sqlite3.Connection, notebook_id: int, user_id: int) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT * FROM ai_chat_sessions WHERE notebook_id = ? AND user_id = ? "
        "AND deleted_at IS NULL ORDER BY id DESC LIMIT 1",
        (notebook_id, user_id),
    ).fetchone()


def _session_response(conn: sqlite3.Connection, session: sqlite3.Row | None) -> dict[str, Any]:
    if session is None:
        return {"session": None, "messages": []}
    rows = conn.execute(
        "SELECT * FROM ai_chat_messages WHERE session_id = ? ORDER BY id",
        (session["id"],),
    ).fetchall()
    return {
        "session": {
            "id": session["id"],
            "notebookId": session["notebook_id"],
            "goal": session["goal"],
            "planMode": bool(session["plan_mode"]),
            "modelId": session["model_id"],
            "modelLabel": session["model_label"],
            "providerKind": session["provider_kind"],
            "createdAt": session["created_at"],
            "updatedAt": session["updated_at"],
        },
        "messages": [_public_message(row) for row in rows],
    }


def _owned_reference_ids(
    conn: sqlite3.Connection, ids: list[int], owner_id: int
) -> list[int]:
    wanted = list(dict.fromkeys(int(i) for i in ids if int(i) > 0))[:20]
    if not wanted:
        return []
    placeholders = ",".join("?" for _ in wanted)
    rows = conn.execute(
        f"SELECT id FROM model_references WHERE id IN ({placeholders}) "
        "AND owner_id = ? AND deleted_at IS NULL",
        (*wanted, owner_id),
    ).fetchall()
    allowed = {int(row["id"]) for row in rows}
    return [i for i in wanted if i in allowed]


@router.get("/notebooks/{notebook_id}/ai-session")
def get_ai_session(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        _accessible_notebook(conn, notebook_id, user["id"], "read")
        return _session_response(conn, _active_session(conn, notebook_id, user["id"]))


@router.put("/notebooks/{notebook_id}/ai-session")
def save_ai_session(
    notebook_id: int,
    payload: AiSessionPayload,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Replace the active session's metadata and messages atomically.

    Feedback and execution status already recorded on the server are preserved
    when a debounced autosave arrives with stale client state.
    """
    with connect() as conn:
        _accessible_notebook(conn, notebook_id, user["id"], "read")
        ts = now_iso()
        session = _active_session(conn, notebook_id, user["id"])
        if session is None:
            cursor = conn.execute(
                "INSERT INTO ai_chat_sessions (notebook_id, user_id, goal, plan_mode, "
                "model_id, model_label, provider_kind, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    notebook_id,
                    user["id"],
                    payload.goal,
                    int(payload.planMode),
                    payload.modelId,
                    payload.modelLabel,
                    payload.providerKind,
                    ts,
                    ts,
                ),
            )
            session_id = int(cursor.lastrowid)
        else:
            session_id = int(session["id"])
            conn.execute(
                "UPDATE ai_chat_sessions SET goal = ?, plan_mode = ?, model_id = ?, "
                "model_label = ?, provider_kind = ?, updated_at = ? WHERE id = ?",
                (
                    payload.goal,
                    int(payload.planMode),
                    payload.modelId,
                    payload.modelLabel,
                    payload.providerKind,
                    ts,
                    session_id,
                ),
            )

        existing = {
            row["client_id"]: row
            for row in conn.execute(
                "SELECT * FROM ai_chat_messages WHERE session_id = ?", (session_id,)
            ).fetchall()
        }
        seen: set[str] = set()
        conn.execute("DELETE FROM ai_chat_messages WHERE session_id = ?", (session_id,))
        for item in payload.messages:
            client_id = item.clientId.strip()
            if not client_id or client_id in seen:
                continue
            seen.add(client_id)
            prev = existing.get(client_id)
            refs = _owned_reference_ids(conn, item.usedReferences, user["id"])
            feedback = (prev["feedback"] if prev and prev["feedback"] else item.feedback)
            if feedback not in ("", "adopted", "rejected"):
                feedback = ""
            status = item.executionStatus
            if prev and prev["execution_status"] and not status:
                status = prev["execution_status"]
            conn.execute(
                "INSERT INTO ai_chat_messages (session_id, client_id, role, content, "
                "images_json, model_id, model_label, used_references_json, "
                "execution_status, feedback, feedback_at, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    session_id,
                    client_id,
                    item.role,
                    item.content,
                    json.dumps(item.images, ensure_ascii=False),
                    item.modelId,
                    item.modelLabel,
                    json.dumps(refs),
                    status,
                    feedback,
                    prev["feedback_at"] if prev else None,
                    prev["created_at"] if prev else ts,
                ),
            )
        return _session_response(
            conn,
            conn.execute(
                "SELECT * FROM ai_chat_sessions WHERE id = ?", (session_id,)
            ).fetchone(),
        )


@router.delete("/notebooks/{notebook_id}/ai-session")
def delete_ai_session(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        _accessible_notebook(conn, notebook_id, user["id"], "read")
        session = _active_session(conn, notebook_id, user["id"])
        if session is not None:
            conn.execute(
                "DELETE FROM ai_chat_messages WHERE session_id = ?", (session["id"],)
            )
            conn.execute(
                "UPDATE ai_chat_sessions SET deleted_at = ?, updated_at = ? WHERE id = ?",
                (now_iso(), now_iso(), session["id"]),
            )
        return {"ok": True}


@router.get("/ai/reference-feedback")
def get_reference_feedback(user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION))):
    """Adoption stats and review hints for the current user's reference library."""
    with connect() as conn:
        stats = feedback_stats(conn, user["id"])
        titles = {
            int(row["id"]): row["title"]
            for row in conn.execute(
                "SELECT id, title FROM model_references WHERE owner_id = ? AND deleted_at IS NULL",
                (user["id"],),
            ).fetchall()
        }
        items = [
            {"referenceId": ref_id, "title": titles.get(ref_id, f"参考 {ref_id}"), **stat}
            for ref_id, stat in sorted(stats.items(), key=lambda kv: kv[0])
            if ref_id in titles
        ]
        return {
            "items": items,
            "needsReviewCount": sum(1 for item in items if item["needsReview"]),
            "reviewThreshold": REVIEW_REJECT_STREAK,
        }


@router.post("/ai/feedback")
def submit_ai_feedback(
    payload: AiFeedbackPayload,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Record adopted / rejected / cleared feedback for an assistant reply's references."""
    with connect() as conn:
        _accessible_notebook(conn, payload.notebookId, user["id"], "read")
        session = _active_session(conn, payload.notebookId, user["id"])
        if session is None:
            raise HTTPException(status_code=404, detail="会话不存在或已清空")
        message = conn.execute(
            "SELECT * FROM ai_chat_messages WHERE session_id = ? AND client_id = ?",
            (session["id"], payload.clientId),
        ).fetchone()
        if message is None:
            raise HTTPException(status_code=404, detail="会话消息不存在")
        refs = _owned_reference_ids(
            conn, _load_json(message["used_references_json"], []), user["id"]
        )
        ts = now_iso()
        if payload.feedback == "cleared":
            conn.execute(
                "DELETE FROM reference_feedback WHERE user_id = ? AND client_id = ?",
                (user["id"], payload.clientId),
            )
            conn.execute(
                "UPDATE ai_chat_messages SET feedback = '', feedback_at = NULL WHERE id = ?",
                (message["id"],),
            )
        else:
            for ref_id in refs:
                conn.execute(
                    "INSERT INTO reference_feedback (user_id, notebook_id, client_id, "
                    "reference_id, status, source, created_at, updated_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT (user_id, client_id, reference_id) DO UPDATE SET "
                    "status = excluded.status, source = excluded.source, "
                    "updated_at = excluded.updated_at",
                    (
                        user["id"],
                        payload.notebookId,
                        payload.clientId,
                        ref_id,
                        payload.feedback,
                        payload.source,
                        ts,
                        ts,
                    ),
                )
            conn.execute(
                "UPDATE ai_chat_messages SET feedback = ?, feedback_at = ? WHERE id = ?",
                (payload.feedback, ts, message["id"]),
            )
        return {
            "clientId": payload.clientId,
            "feedback": payload.feedback,
            "referenceIds": refs,
            "stats": feedback_stats(conn, user["id"]),
        }
