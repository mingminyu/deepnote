"""REST API for the analysis notebook workspace.

Imported at the end of ``api.py`` so the shared auth / data-source helpers are
already defined. Keeping these routes in their own module makes the notebook
feature (directories, notebooks, snapshots, execution) easy to maintain.
"""

from __future__ import annotations

import asyncio
import json
import os
import queue
import re
import shutil
import subprocess
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, WebSocket, WebSocketDisconnect, status
from fastapi.responses import FileResponse, StreamingResponse

# Shared helpers are defined by api.py before this module is imported.
from .api import (
    USER_SELECT,
    has_permission,
    load_visible_data_source,
    public_user,
    require,
)
from .auth import decode_token
from .db import DB_PATH, connect, now_iso
from .execution import (
    _jupyter_kernelspecs,
    _resolve_interpreter,
    complete_python,
    discover_kernels,
    execute_python,
    execute_python_with_stream,
    execute_sql,
    interrupt_python,
    restart_python,
    stop_session,
)
from .schemas import (
    AnalysisDirCreate,
    AnalysisDirUpdate,
    AnalysisNotebookCreate,
    AnalysisNotebookMove,
    AnalysisNotebookSave,
    AnalysisVersionCreate,
    NotebookCommentDelete,
    NotebookCommentWrite,
    NotebookSharesUpdate,
    PermissionRequestCreate,
    PythonCompleteRequest,
    PythonExecRequest,
    SqlExecRequest,
)

# api.py already mounts this router under /api; no prefix here.
router = APIRouter()
ANALYSIS_PERMISSION = "menu:workspace.analysis"

# Sharing levels are cumulative: a higher level includes everything below it.
# The owner is treated as holding the highest level without a share row.
PERMISSION_RANK = {"read": 1, "edit": 2, "copy": 3, "delete": 4}
PERMISSION_LABELS = {
    "read": "可阅读",
    "edit": "可编辑",
    "copy": "可复制",
    "delete": "可删除",
}

# Items stay in the trash for this many days, then are purged automatically.
TRASH_RETENTION_DAYS = 10


def _trash_cutoff() -> str:
    return (
        datetime.now() - timedelta(days=TRASH_RETENTION_DAYS)
    ).isoformat(timespec="seconds")


def _purge_expired_trash(conn) -> None:
    """Hard-delete trash items older than the retention window."""
    cutoff = _trash_cutoff()
    for row in conn.execute(
        "SELECT id FROM analysis_notebooks "
        "WHERE deleted_at IS NOT NULL AND deleted_at < ?",
        (cutoff,),
    ).fetchall():
        conn.execute(
            "DELETE FROM analysis_versions WHERE notebook_id = ?", (row["id"],)
        )
        conn.execute(
            "DELETE FROM analysis_notebook_shares WHERE notebook_id = ?", (row["id"],)
        )
        conn.execute(
            "DELETE FROM analysis_notebook_permission_requests WHERE notebook_id = ?",
            (row["id"],),
        )
    conn.execute(
        "DELETE FROM analysis_notebooks "
        "WHERE deleted_at IS NOT NULL AND deleted_at < ?",
        (cutoff,),
    )
    conn.execute(
        "DELETE FROM analysis_dirs WHERE deleted_at IS NOT NULL AND deleted_at < ?",
        (cutoff,),
    )


def _dir_subtree_ids(conn, root_id: int, user_id: int) -> list[int]:
    """Collect a directory and all descendants, alive or deleted.

    Used both when soft-deleting a project (descendants are still alive) and
    when purging one from the trash (descendants were deleted in the same
    batch — a deleted root cannot contain live children).
    """
    ids: list[int] = [root_id]
    queue: list[int] = [root_id]
    while queue:
        current = queue.pop()
        for child in conn.execute(
            "SELECT id FROM analysis_dirs WHERE parent_id = ? AND owner_id = ?",
            (current, user_id),
        ).fetchall():
            ids.append(child["id"])
            queue.append(child["id"])
    return ids


def _placeholders(values: list[int]) -> str:
    return ", ".join("?" for _ in values)


def _owned_dir(conn, dir_id: int, user_id: int) -> Any:
    row = conn.execute(
        "SELECT * FROM analysis_dirs "
        "WHERE id = ? AND owner_id = ? AND deleted_at IS NULL",
        (dir_id, user_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="项目不存在")
    return row


def _owned_notebook(conn, notebook_id: int, user_id: int) -> Any:
    row = conn.execute(
        "SELECT * FROM analysis_notebooks "
        "WHERE id = ? AND owner_id = ? AND deleted_at IS NULL",
        (notebook_id, user_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="笔记不存在")
    return row


def _accessible_notebook(
    conn, notebook_id: int, user_id: int, required: str = "read"
) -> tuple[Any, str]:
    """Resolve a notebook by ownership or an explicit share grant.

    Returns the row plus the effective permission. Owners always hold the
    highest level; other users need a share row with enough rank.
    """
    row = conn.execute(
        "SELECT * FROM analysis_notebooks WHERE id = ? AND deleted_at IS NULL",
        (notebook_id,),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="笔记不存在")
    if row["owner_id"] == user_id:
        permission = "delete"
    else:
        share = conn.execute(
            "SELECT permission FROM analysis_notebook_shares "
            "WHERE notebook_id = ? AND user_id = ?",
            (notebook_id, user_id),
        ).fetchone()
        if share is None:
            raise HTTPException(status_code=403, detail="没有访问该笔记的权限")
        permission = share["permission"]
    if PERMISSION_RANK.get(permission, 0) < PERMISSION_RANK[required]:
        raise HTTPException(
            status_code=403,
            detail=f"需要「{PERMISSION_LABELS[required]}」权限才能执行此操作",
        )
    return row, permission


def _unique_sibling_name(
    conn,
    table: str,
    owner_id: int,
    parent_col: str,
    parent_id: int,
    name: str,
    exclude_id: int = 0,
) -> str:
    """Avoid UNIQUE collisions by appending （2）, （3）, … to sibling names."""
    base = name.strip()
    candidate = base
    index = 1
    while True:
        sql = (
            f"SELECT id FROM {table} WHERE owner_id = ? AND {parent_col} = ? "
            "AND name = ? AND deleted_at IS NULL"
        )
        params: list[Any] = [owner_id, parent_id, candidate]
        if exclude_id:
            sql += " AND id != ?"
            params.append(exclude_id)
        if conn.execute(sql, params).fetchone() is None:
            return candidate
        index += 1
        candidate = f"{base}（{index}）"


def _next_sort(conn, table: str, owner_id: int, parent_col: str, parent_id: int) -> int:
    row = conn.execute(
        f"SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM {table} "
        f"WHERE owner_id = ? AND {parent_col} = ?",
        (owner_id, parent_id),
    ).fetchone()
    return int(row["n"])


def _dir_is_descendant(
    conn, dir_id: int, candidate_parent: int, user_id: int
) -> bool:
    """True when moving dir_id under candidate_parent would create a cycle."""
    seen: set[int] = set()
    current = candidate_parent
    while current and current not in seen:
        if current == dir_id:
            return True
        seen.add(current)
        row = conn.execute(
            "SELECT parent_id FROM analysis_dirs WHERE id = ? AND owner_id = ?",
            (current, user_id),
        ).fetchone()
        if row is None:
            break
        current = row["parent_id"]
    return False


def _dir_archived(conn, dir_id: int, user_id: int) -> bool:
    """True when dir_id itself or any of its ancestors is archived."""
    seen: set[int] = set()
    current = dir_id
    while current and current not in seen:
        seen.add(current)
        row = conn.execute(
            "SELECT parent_id, archived FROM analysis_dirs "
            "WHERE id = ? AND owner_id = ?",
            (current, user_id),
        ).fetchone()
        if row is None:
            break
        if row["archived"]:
            return True
        current = row["parent_id"]
    return False


def _ensure_project_editable(conn, dir_id: int, user_id: int) -> None:
    if _dir_archived(conn, dir_id, user_id):
        raise HTTPException(
            status_code=403, detail="项目已归档，解除归档后才能编辑"
        )


def _ensure_notebook_editable(conn, row: Any) -> None:
    """Archived projects stay read-only for owners and shared users alike."""
    if row["dir_id"] and _dir_archived(conn, row["dir_id"], row["owner_id"]):
        raise HTTPException(
            status_code=403, detail="项目已归档，解除归档后才能编辑"
        )


def _comment_stamp() -> str:
    return (
        datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    )


WIDTH_MODES = {"default", "wide", "full"}
FONT_SIZES = {12, 13, 14, 16, 18, 20}


def _default_cells() -> str:
    return json.dumps(
        [
            {
                "id": uuid.uuid4().hex,
                "language": "python",
                "source": "",
                "explain": True,
                "dataSourceId": 0,
                "outputs": [],
                "executionCount": None,
                "comments": [],
            }
        ],
        ensure_ascii=False,
    )


def public_notebook(
    row: Any,
    with_cells: bool = True,
    permission: str | None = None,
    owner_name: str | None = None,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "id": row["id"],
        "dirId": row["dir_id"],
        "name": row["name"],
        "kernel": row["kernel"],
        "widthMode": row["width_mode"] or "default",
        "defaultDataSourceId": row["default_data_source_id"],
        "fontSize": row["font_size"] if row["font_size"] in FONT_SIZES else 13,
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }
    if permission is not None:
        result["permission"] = permission
        result["isOwner"] = permission == "delete"
    if owner_name is not None:
        result["ownerName"] = owner_name
    if with_cells:
        try:
            result["cells"] = json.loads(row["cells"] or "[]")
        except json.JSONDecodeError:
            result["cells"] = []
    return result


def _create_snapshot(
    conn,
    notebook_id: int,
    row: Any,
    label: str = "",
    is_auto: bool = False,
) -> int:
    version = conn.execute(
        "SELECT COALESCE(MAX(version), 0) + 1 AS n FROM analysis_versions "
        "WHERE notebook_id = ?",
        (notebook_id,),
    ).fetchone()["n"]
    try:
        cells = json.loads(row["cells"] or "[]")
    except json.JSONDecodeError:
        cells = []
    snapshot = json.dumps(
        {"name": row["name"], "kernel": row["kernel"], "cells": cells},
        ensure_ascii=False,
    )
    conn.execute(
        "INSERT INTO analysis_versions "
        "(notebook_id, version, label, snapshot, is_auto, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (notebook_id, version, label, snapshot, int(is_auto), now_iso()),
    )
    return int(version)


def _validate_kernel(kernel: str) -> str:
    kernel = kernel.strip()
    if not kernel:
        return kernel
    valid = {item["id"] for item in discover_kernels()}
    if kernel in valid:
        return kernel
    # 兼容旧笔记中保存的 kernelspec 相对路径（如 "python"），解析到实际解释器。
    if kernel in ("python", "python3"):
        for interpreter, _ in _jupyter_kernelspecs():
            if interpreter in valid:
                return interpreter
    resolved = _resolve_interpreter(kernel)
    if resolved and resolved in valid:
        return resolved
    raise HTTPException(status_code=400, detail="所选内核不可用，请重新选择")


# --------------------------------------------------------------------------- //
# Media cells: local upload + authenticated playback
# --------------------------------------------------------------------------- //
# Single `media` cell type covers both audio and video; the kind is derived from
# the file extension (or optional explicit override) on the client.
MEDIA_DIR = Path(
    os.getenv(
        "DEEPNOTE_MEDIA_DIR",
        str(DB_PATH.parent / "notebook_media"),
    )
)
MAX_MEDIA_BYTES = 100 * 1024 * 1024  # 100 MB
MEDIA_EXTENSIONS: dict[str, tuple[str, str]] = {
    ".mp3": ("audio", "audio/mpeg"),
    ".wav": ("audio", "audio/wav"),
    ".ogg": ("audio", "audio/ogg"),
    ".weba": ("audio", "audio/webm"),
    ".m4a": ("audio", "audio/mp4"),
    ".aac": ("audio", "audio/aac"),
    ".flac": ("audio", "audio/flac"),
    ".opus": ("audio", "audio/opus"),
    ".mp4": ("video", "video/mp4"),
    ".webm": ("video", "video/webm"),
    ".ogv": ("video", "video/ogg"),
    ".mov": ("video", "video/quicktime"),
    ".m4v": ("video", "video/mp4"),
}
MEDIA_FILENAME_RE = re.compile(
    r"^[a-f0-9]{32}\.(" + "|".join(ext.lstrip(".") for ext in MEDIA_EXTENSIONS) + r")$"
)


# Static paths must be declared before /notebooks/{notebook_id}.
@router.get("/notebooks/media/{filename}")
def get_notebook_media(
    filename: str,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Serve an uploaded media file to any logged-in user.

    Filenames are random UUIDs and cannot be enumerated. Keeping playback
    accessible by login (rather than tying it to one notebook id) lets shared,
    duplicated and version-restored notebooks keep their media working.
    """
    if not MEDIA_FILENAME_RE.fullmatch(filename):
        raise HTTPException(status_code=404, detail="媒体文件不存在")
    path = MEDIA_DIR / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="媒体文件不存在")
    ext = path.suffix.lower()
    _, mime = MEDIA_EXTENSIONS[ext]
    return FileResponse(path, media_type=mime)


@router.post("/notebooks/{notebook_id}/media")
async def upload_notebook_media(
    notebook_id: int,
    file: UploadFile = File(...),
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Upload a local audio/video file for a media cell and return its URL."""
    with connect() as conn:
        row, _ = _accessible_notebook(conn, notebook_id, user["id"], "edit")
        _ensure_notebook_editable(conn, row)

    original = Path(file.filename or "").name.strip()
    ext = Path(original).suffix.lower()
    content_type = (file.content_type or "").lower()
    # Browsers tag WebM/Ogg audio with an audio/* MIME type; pick a matching
    # extension so the stored filename alone identifies the player element.
    if ext == ".webm" and content_type.startswith("audio/"):
        ext = ".weba"
    elif ext == ".ogg" and content_type.startswith("video/"):
        ext = ".ogv"
    if ext not in MEDIA_EXTENSIONS:
        allowed = "、".join(sorted(MEDIA_EXTENSIONS))
        raise HTTPException(
            status_code=400,
            detail=f"不支持的媒体格式，请使用：{allowed}",
        )
    kind, mime = MEDIA_EXTENSIONS[ext]
    stored_name = f"{uuid.uuid4().hex}{ext}"
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    tmp_path = MEDIA_DIR / f".{stored_name}.part"
    size = 0
    try:
        with tmp_path.open("wb") as target:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_MEDIA_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail="媒体文件不能超过 100 MB",
                    )
                target.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="媒体文件为空")
        shutil.move(str(tmp_path), str(MEDIA_DIR / stored_name))
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    finally:
        await file.close()
    return {
        "url": f"/api/notebooks/media/{stored_name}",
        "name": original or stored_name,
        "size": size,
        "mime": mime,
        "kind": kind,
    }


@router.get("/notebooks/kernels")
def list_analysis_kernels(
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    return discover_kernels()


@router.get("/notebooks/tree")
def analysis_notebook_tree(
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        _purge_expired_trash(conn)
        dirs = conn.execute(
            "SELECT id, parent_id, name, description, sort_order, archived, pinned "
            "FROM analysis_dirs "
            "WHERE owner_id = ? AND deleted_at IS NULL "
            "ORDER BY parent_id, sort_order, id",
            (user["id"],),
        ).fetchall()
        notebooks = conn.execute(
            "SELECT id, dir_id, name, kernel, sort_order, updated_at "
            "FROM analysis_notebooks WHERE owner_id = ? AND deleted_at IS NULL "
            "ORDER BY dir_id, sort_order, id",
            (user["id"],),
        ).fetchall()
    return {
        "dirs": [
            {
                "id": row["id"],
                "parentId": row["parent_id"],
                "name": row["name"],
                "description": row["description"],
                "sortOrder": row["sort_order"],
                "archived": bool(row["archived"]),
                "pinned": bool(row["pinned"]),
            }
            for row in dirs
        ],
        "notebooks": [
            {
                "id": row["id"],
                "dirId": row["dir_id"],
                "name": row["name"],
                "kernel": row["kernel"],
                "sortOrder": row["sort_order"],
                "updatedAt": row["updated_at"],
            }
            for row in notebooks
        ],
    }


@router.get("/notebooks/shareable-users")
def list_notebook_shareable_users(
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Active users that can receive a notebook grant, excluding the caller."""
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, username, name, department FROM users "
            "WHERE is_active = 1 AND id != ? ORDER BY name, id",
            (user["id"],),
        ).fetchall()
    return [
        {
            "id": row["id"],
            "username": row["username"],
            "name": row["name"],
            "department": row["department"],
        }
        for row in rows
    ]


@router.get("/notebooks/shared")
def list_shared_notebooks(
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Notebooks explicitly shared with the current user, with effective level."""
    with connect() as conn:
        rows = conn.execute(
            "SELECT n.id, n.dir_id, n.name, n.kernel, n.sort_order, n.updated_at, "
            "s.permission, u.name AS owner_name "
            "FROM analysis_notebook_shares s "
            "JOIN analysis_notebooks n ON n.id = s.notebook_id "
            "JOIN users u ON u.id = n.owner_id "
            "WHERE s.user_id = ? AND n.deleted_at IS NULL "
            "ORDER BY n.updated_at DESC, n.id",
            (user["id"],),
        ).fetchall()
    return [
        {
            "id": row["id"],
            "dirId": row["dir_id"],
            "name": row["name"],
            "kernel": row["kernel"],
            "sortOrder": row["sort_order"],
            "updatedAt": row["updated_at"],
            "permission": row["permission"],
            "ownerName": row["owner_name"],
        }
        for row in rows
    ]


@router.get("/notebooks/{notebook_id}/shares")
def list_notebook_shares(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Only the owner can inspect who else has access to a notebook."""
    with connect() as conn:
        _owned_notebook(conn, notebook_id, user["id"])
        rows = conn.execute(
            "SELECT s.user_id, s.permission, u.username, u.name, u.department, "
            "s.created_at, s.updated_at "
            "FROM analysis_notebook_shares s JOIN users u ON u.id = s.user_id "
            "WHERE s.notebook_id = ? ORDER BY u.id",
            (notebook_id,),
        ).fetchall()
    return [
        {
            "userId": row["user_id"],
            "username": row["username"],
            "name": row["name"],
            "department": row["department"],
            "permission": row["permission"],
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
        }
        for row in rows
    ]


@router.put("/notebooks/{notebook_id}/shares")
def update_notebook_shares(
    notebook_id: int,
    body: NotebookSharesUpdate,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Replace the grant list. Omitting a user revokes their access."""
    with connect() as conn:
        _owned_notebook(conn, notebook_id, user["id"])
        wanted: dict[int, str] = {}
        for item in body.shares:
            if item.user_id == user["id"]:
                continue  # the owner always holds the highest level
            if item.user_id not in wanted:
                wanted[item.user_id] = item.permission
        for user_id in wanted:
            if conn.execute("SELECT 1 FROM users WHERE id = ?", (user_id,)).fetchone() is None:
                raise HTTPException(status_code=404, detail="被授权用户不存在")
        existing = {
            row["user_id"]: row["permission"]
            for row in conn.execute(
                "SELECT user_id, permission FROM analysis_notebook_shares "
                "WHERE notebook_id = ?",
                (notebook_id,),
            ).fetchall()
        }
        ts = now_iso()
        for user_id in set(existing) - set(wanted):
            conn.execute(
                "DELETE FROM analysis_notebook_shares "
                "WHERE notebook_id = ? AND user_id = ?",
                (notebook_id, user_id),
            )
        for user_id, permission in wanted.items():
            if user_id in existing:
                if existing[user_id] != permission:
                    conn.execute(
                        "UPDATE analysis_notebook_shares "
                        "SET permission = ?, updated_at = ? "
                        "WHERE notebook_id = ? AND user_id = ?",
                        (permission, ts, notebook_id, user_id),
                    )
            else:
                conn.execute(
                    "INSERT INTO analysis_notebook_shares "
                    "(notebook_id, user_id, permission, created_at, updated_at) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (notebook_id, user_id, permission, ts, ts),
                )
    return list_notebook_shares(notebook_id, user)


# --------------------------------------------------------------------------- #
# Permission requests: shared users ask the owner to raise their level.
# --------------------------------------------------------------------------- #
def _public_permission_request(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "notebookId": row["notebook_id"],
        "userId": row["user_id"],
        "username": row["username"],
        "name": row["name"],
        "department": row["department"],
        "permission": row["permission"],
        "message": row["message"],
        "status": row["status"],
        "createdAt": row["created_at"],
        "resolvedAt": row["resolved_at"],
    }


_REQUEST_SELECT = (
    "SELECT r.*, u.username, u.name, u.department "
    "FROM analysis_notebook_permission_requests r "
    "JOIN users u ON u.id = r.user_id "
)


@router.post("/notebooks/{notebook_id}/permission-requests")
def create_permission_request(
    notebook_id: int,
    body: PermissionRequestCreate,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Ask the owner for read / edit / copy access to a notebook."""
    with connect() as conn:
        notebook = conn.execute(
            "SELECT id, owner_id, name FROM analysis_notebooks "
            "WHERE id = ? AND deleted_at IS NULL",
            (notebook_id,),
        ).fetchone()
        if notebook is None:
            raise HTTPException(status_code=404, detail="笔记不存在")
        if notebook["owner_id"] == user["id"]:
            raise HTTPException(status_code=400, detail="你是笔记所有者，无需申请权限")
        share = conn.execute(
            "SELECT permission FROM analysis_notebook_shares "
            "WHERE notebook_id = ? AND user_id = ?",
            (notebook_id, user["id"]),
        ).fetchone()
        permission = share["permission"] if share is not None else ""
        if body.permission == "read":
            if share is not None:
                raise HTTPException(status_code=400, detail="你已具备该权限，无需重复申请")
        else:
            if PERMISSION_RANK.get(permission, 0) < PERMISSION_RANK["read"]:
                raise HTTPException(status_code=403, detail="请先申请阅读权限，再申请更高权限")
            if PERMISSION_RANK[permission] >= PERMISSION_RANK[body.permission]:
                raise HTTPException(status_code=400, detail="你已具备该权限，无需重复申请")
        now = now_iso()
        pending = conn.execute(
            "SELECT id FROM analysis_notebook_permission_requests "
            "WHERE notebook_id = ? AND user_id = ? AND permission = ? AND status = 'pending'",
            (notebook_id, user["id"], body.permission),
        ).fetchone()
        if pending is not None:
            conn.execute(
                "UPDATE analysis_notebook_permission_requests "
                "SET message = ?, created_at = ? WHERE id = ?",
                (body.message.strip(), now, pending["id"]),
            )
            request_id = pending["id"]
        else:
            request_id = conn.execute(
                "INSERT INTO analysis_notebook_permission_requests "
                "(notebook_id, user_id, permission, message, status, created_at) "
                "VALUES (?, ?, ?, ?, 'pending', ?)",
                (notebook_id, user["id"], body.permission, body.message.strip(), now),
            ).lastrowid
        row = conn.execute(
            _REQUEST_SELECT + "WHERE r.id = ?", (request_id,)
        ).fetchone()
    return _public_permission_request(row)


@router.get("/notebooks/{notebook_id}/permission-requests")
def list_permission_requests(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Pending requests for a notebook; the owner alone can inspect them."""
    with connect() as conn:
        _owned_notebook(conn, notebook_id, user["id"])
        rows = conn.execute(
            _REQUEST_SELECT
            + "WHERE r.notebook_id = ? AND r.status = 'pending' "
            "ORDER BY r.created_at DESC, r.id DESC",
            (notebook_id,),
        ).fetchall()
    return [_public_permission_request(row) for row in rows]


def _resolve_permission_request(
    notebook_id: int, request_id: int, decision: str, user: dict[str, Any]
) -> list[dict[str, Any]]:
    with connect() as conn:
        _owned_notebook(conn, notebook_id, user["id"])
        req = conn.execute(
            "SELECT * FROM analysis_notebook_permission_requests "
            "WHERE id = ? AND notebook_id = ? AND status = 'pending'",
            (request_id, notebook_id),
        ).fetchone()
        if req is None:
            raise HTTPException(status_code=404, detail="申请不存在或已处理")
        if decision == "approved":
            if conn.execute(
                "SELECT 1 FROM users WHERE id = ?", (req["user_id"],)
            ).fetchone() is None:
                raise HTTPException(status_code=404, detail="申请人不存在")
            now = now_iso()
            share = conn.execute(
                "SELECT permission FROM analysis_notebook_shares "
                "WHERE notebook_id = ? AND user_id = ?",
                (notebook_id, req["user_id"]),
            ).fetchone()
            if share is None:
                conn.execute(
                    "INSERT INTO analysis_notebook_shares "
                    "(notebook_id, user_id, permission, created_at, updated_at) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (notebook_id, req["user_id"], req["permission"], now, now),
                )
            elif PERMISSION_RANK[share["permission"]] < PERMISSION_RANK[req["permission"]]:
                conn.execute(
                    "UPDATE analysis_notebook_shares "
                    "SET permission = ?, updated_at = ? "
                    "WHERE notebook_id = ? AND user_id = ?",
                    (req["permission"], now, notebook_id, req["user_id"]),
                )
        conn.execute(
            "UPDATE analysis_notebook_permission_requests "
            "SET status = ?, resolved_at = ?, resolved_by = ? WHERE id = ?",
            (decision, now_iso(), user["id"], request_id),
        )
    return list_permission_requests(notebook_id, user)


@router.post("/notebooks/{notebook_id}/permission-requests/{request_id}/approve")
def approve_permission_request(
    notebook_id: int,
    request_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Grant the requested level (never downgrade an existing grant)."""
    return _resolve_permission_request(notebook_id, request_id, "approved", user)


@router.post("/notebooks/{notebook_id}/permission-requests/{request_id}/reject")
def reject_permission_request(
    notebook_id: int,
    request_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Reject a pending request without changing any grant."""
    return _resolve_permission_request(notebook_id, request_id, "rejected", user)


# --------------------------------------------------------------------------- #
# Trash: soft-deleted items are kept for TRASH_RETENTION_DAYS, then purged.
# Static paths must be declared before /notebooks/{notebook_id}.
# --------------------------------------------------------------------------- #
@router.get("/notebooks/trash")
def analysis_trash(user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION))):
    with connect() as conn:
        _purge_expired_trash(conn)
        deleted_dirs = conn.execute(
            "SELECT id, parent_id, name, deleted_at FROM analysis_dirs "
            "WHERE owner_id = ? AND deleted_at IS NOT NULL "
            "ORDER BY deleted_at DESC, id",
            (user["id"],),
        ).fetchall()
        deleted_notebooks = conn.execute(
            "SELECT id, dir_id, name, deleted_at FROM analysis_notebooks "
            "WHERE owner_id = ? AND deleted_at IS NOT NULL "
            "ORDER BY deleted_at DESC, id",
            (user["id"],),
        ).fetchall()
    deleted_dir_ids = {row["id"] for row in deleted_dirs}
    return {
        "dirs": [
            {
                "id": row["id"],
                "parentId": row["parent_id"],
                "name": row["name"],
                "deletedAt": row["deleted_at"],
            }
            # Only delete-roots are listed; children reappear when the root
            # is restored because the whole subtree shares the batch timestamp.
            for row in deleted_dirs
            if row["parent_id"] not in deleted_dir_ids
        ],
        "notebooks": [
            {
                "id": row["id"],
                "dirId": row["dir_id"],
                "name": row["name"],
                "deletedAt": row["deleted_at"],
            }
            for row in deleted_notebooks
            if row["dir_id"] not in deleted_dir_ids
        ],
    }


@router.delete("/notebooks/trash", status_code=status.HTTP_204_NO_CONTENT)
def empty_analysis_trash(
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Permanently delete every trashed item of the current user."""
    with connect() as conn:
        for row in conn.execute(
            "SELECT id FROM analysis_notebooks "
            "WHERE owner_id = ? AND deleted_at IS NOT NULL",
            (user["id"],),
        ).fetchall():
            conn.execute(
                "DELETE FROM analysis_versions WHERE notebook_id = ?", (row["id"],)
            )
            conn.execute(
                "DELETE FROM analysis_notebook_shares WHERE notebook_id = ?", (row["id"],)
            )
            conn.execute(
                "DELETE FROM analysis_notebook_permission_requests WHERE notebook_id = ?",
                (row["id"],),
            )
        conn.execute(
            "DELETE FROM analysis_notebooks "
            "WHERE owner_id = ? AND deleted_at IS NOT NULL",
            (user["id"],),
        )
        conn.execute(
            "DELETE FROM analysis_dirs WHERE owner_id = ? AND deleted_at IS NOT NULL",
            (user["id"],),
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notebooks/dirs/{dir_id}/restore")
def restore_analysis_dir(
    dir_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Restore a deleted project and the subtree deleted in the same batch."""
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM analysis_dirs "
            "WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL",
            (dir_id, user["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="垃圾箱中不存在该项目")
        batch_ts = row["deleted_at"]

        # Lift to root when the parent is gone or still in the trash.
        parent_id = row["parent_id"]
        if parent_id:
            parent = conn.execute(
                "SELECT deleted_at FROM analysis_dirs WHERE id = ? AND owner_id = ?",
                (parent_id, user["id"]),
            ).fetchone()
            if parent is None or parent["deleted_at"] is not None:
                parent_id = 0
        name = _unique_sibling_name(
            conn, "analysis_dirs", user["id"], "parent_id", parent_id, row["name"], dir_id
        )
        conn.execute(
            "UPDATE analysis_dirs SET deleted_at = NULL, parent_id = ?, name = ?, "
            "updated_at = ? WHERE id = ?",
            (parent_id, name, now_iso(), dir_id),
        )

        # Restore descendant directories deleted in the same batch.
        restored_ids = [dir_id]
        queue: list[int] = [dir_id]
        while queue:
            current = queue.pop()
            for child in conn.execute(
                "SELECT * FROM analysis_dirs "
                "WHERE parent_id = ? AND owner_id = ? AND deleted_at = ?",
                (current, user["id"], batch_ts),
            ).fetchall():
                child_name = _unique_sibling_name(
                    conn,
                    "analysis_dirs",
                    user["id"],
                    "parent_id",
                    current,
                    child["name"],
                    child["id"],
                )
                conn.execute(
                    "UPDATE analysis_dirs SET deleted_at = NULL, name = ?, "
                    "updated_at = ? WHERE id = ?",
                    (child_name, now_iso(), child["id"]),
                )
                restored_ids.append(child["id"])
                queue.append(child["id"])

        for notebook in conn.execute(
            "SELECT * FROM analysis_notebooks "
            f"WHERE dir_id IN ({_placeholders(restored_ids)}) "
            "AND owner_id = ? AND deleted_at = ?",
            [*restored_ids, user["id"], batch_ts],
        ).fetchall():
            nb_name = _unique_sibling_name(
                conn,
                "analysis_notebooks",
                user["id"],
                "dir_id",
                notebook["dir_id"],
                notebook["name"],
                notebook["id"],
            )
            conn.execute(
                "UPDATE analysis_notebooks SET deleted_at = NULL, name = ?, "
                "updated_at = ? WHERE id = ?",
                (nb_name, now_iso(), notebook["id"]),
            )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/notebooks/dirs/{dir_id}/purge", status_code=status.HTTP_204_NO_CONTENT)
def purge_analysis_dir(
    dir_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Permanently delete one trashed project and everything inside it."""
    with connect() as conn:
        row = conn.execute(
            "SELECT id FROM analysis_dirs "
            "WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL",
            (dir_id, user["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="垃圾箱中不存在该项目")
        ids = _dir_subtree_ids(conn, dir_id, user["id"])
        for nb in conn.execute(
            "SELECT id FROM analysis_notebooks "
            f"WHERE dir_id IN ({_placeholders(ids)}) AND owner_id = ?",
            [*ids, user["id"]],
        ).fetchall():
            conn.execute(
                "DELETE FROM analysis_versions WHERE notebook_id = ?", (nb["id"],)
            )
            conn.execute(
                "DELETE FROM analysis_notebook_shares WHERE notebook_id = ?", (nb["id"],)
            )
            conn.execute(
                "DELETE FROM analysis_notebook_permission_requests WHERE notebook_id = ?",
                (nb["id"],),
            )
            stop_session(nb["id"])
        conn.execute(
            "DELETE FROM analysis_notebooks "
            f"WHERE dir_id IN ({_placeholders(ids)}) AND owner_id = ?",
            [*ids, user["id"]],
        )
        conn.execute(
            f"DELETE FROM analysis_dirs WHERE id IN ({_placeholders(ids)}) AND owner_id = ?",
            [*ids, user["id"]],
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notebooks/{notebook_id}/restore")
def restore_analysis_notebook(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM analysis_notebooks "
            "WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL",
            (notebook_id, user["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="垃圾箱中不存在该笔记")
        dir_id = row["dir_id"]
        if dir_id:
            parent = conn.execute(
                "SELECT deleted_at FROM analysis_dirs WHERE id = ? AND owner_id = ?",
                (dir_id, user["id"]),
            ).fetchone()
            if parent is None or parent["deleted_at"] is not None:
                dir_id = 0
        name = _unique_sibling_name(
            conn, "analysis_notebooks", user["id"], "dir_id", dir_id, row["name"], notebook_id
        )
        conn.execute(
            "UPDATE analysis_notebooks SET deleted_at = NULL, dir_id = ?, name = ?, "
            "updated_at = ? WHERE id = ?",
            (dir_id, name, now_iso(), notebook_id),
        )
        updated = conn.execute(
            "SELECT * FROM analysis_notebooks WHERE id = ?", (notebook_id,)
        ).fetchone()
    return public_notebook(updated)


@router.delete(
    "/notebooks/{notebook_id}/purge", status_code=status.HTTP_204_NO_CONTENT
)
def purge_analysis_notebook(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Permanently delete one trashed notebook and its version snapshots."""
    with connect() as conn:
        row = conn.execute(
            "SELECT id FROM analysis_notebooks "
            "WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL",
            (notebook_id, user["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="垃圾箱中不存在该笔记")
        conn.execute(
            "DELETE FROM analysis_versions WHERE notebook_id = ?", (notebook_id,)
        )
        conn.execute(
            "DELETE FROM analysis_notebook_shares WHERE notebook_id = ?", (notebook_id,)
        )
        conn.execute(
            "DELETE FROM analysis_notebook_permission_requests WHERE notebook_id = ?",
            (notebook_id,),
        )
        conn.execute("DELETE FROM analysis_notebooks WHERE id = ?", (notebook_id,))
    stop_session(notebook_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notebooks/execute/python")
def run_python_cell(
    body: PythonExecRequest,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        row, _ = _accessible_notebook(conn, body.notebook_id, user["id"], "read")
    try:
        return execute_python(body.notebook_id, row["kernel"] or body.kernel, body.code)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/notebooks/execute/python/stream")
def run_python_cell_stream(
    body: PythonExecRequest,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Execute a Python cell with real-time NDJSON stdout/stderr frames.

    Frame sequence: zero or more ``{"type":"stream","name","text"}`` followed by
    one ``{"type":"result", ...}`` (or ``{"type":"error","detail":...}``).
    """
    with connect() as conn:
        row, _ = _accessible_notebook(conn, body.notebook_id, user["id"], "read")
    notebook_id = body.notebook_id
    kernel = row["kernel"] or body.kernel
    code = body.code

    async def generate():
        events: queue.Queue[tuple[str, dict[str, Any]]] = queue.Queue()

        def on_stream(name: str, text: str) -> None:
            events.put(("stream", {"type": "stream", "name": name, "text": text}))

        def execute() -> None:
            try:
                result = execute_python_with_stream(
                    notebook_id, kernel, code, on_stream
                )
                events.put(("result", {"type": "result", **result}))
            except RuntimeError as exc:
                events.put(("result", {"type": "error", "detail": str(exc)}))

        threading.Thread(target=execute, daemon=True).start()
        while True:
            # 不能在 ASGI 事件循环中同步 events.get()，否则会阻塞其它请求与响应写出。
            kind, payload = await asyncio.to_thread(events.get)
            yield json.dumps(payload, ensure_ascii=False, default=str) + "\n"
            if kind == "result":
                break

    return StreamingResponse(
        generate(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/notebooks/complete/python")
def complete_python_cell(
    body: PythonCompleteRequest,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Jupyter-style completions from the notebook's live Python kernel."""
    with connect() as conn:
        row, _ = _accessible_notebook(conn, body.notebook_id, user["id"], "read")
    try:
        return complete_python(
            body.notebook_id,
            row["kernel"] or body.kernel,
            body.code,
            body.cursor,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/notebooks/{notebook_id}/interrupt")
def interrupt_notebook_cell(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Interrupt the running Python cell of an accessible notebook."""
    with connect() as conn:
        _, _ = _accessible_notebook(conn, notebook_id, user["id"], "read")
    return {"interrupted": interrupt_python(notebook_id)}


@router.post("/notebooks/{notebook_id}/restart")
def restart_notebook_kernel(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Restart an accessible notebook's Python kernel (clears variables)."""
    with connect() as conn:
        _, _ = _accessible_notebook(conn, notebook_id, user["id"], "read")
    return {"restarted": restart_python(notebook_id)}


def _project_root_for_notebook(conn: Any, dir_id: int) -> tuple[Path, str]:
    """Resolve a notebook's top-level project folder on disk (auto-created)."""
    name = "root"
    if dir_id:
        cur = conn.execute(
            "SELECT id, parent_id, name FROM analysis_dirs WHERE id = ?",
            (dir_id,),
        ).fetchone()
        seen: set[int] = set()
        names: list[str] = []
        while cur and cur["id"] not in seen:
            seen.add(cur["id"])
            names.append(cur["name"])
            if not cur["parent_id"]:
                break
            cur = conn.execute(
                "SELECT id, parent_id, name FROM analysis_dirs WHERE id = ?",
                (cur["parent_id"],),
            ).fetchone()
        if names:
            name = names[-1]
    safe = re.sub(r"[^\w.\-]+", "_", name.strip()).strip("._")
    if not safe or safe in {".", ".."}:
        safe = "root"
    path = Path(__file__).resolve().parents[2] / "projects" / safe
    path.mkdir(parents=True, exist_ok=True)
    return path, safe


async def _serve_terminal_pty(websocket: WebSocket, path: Path) -> None:
    """Bridge a WebSocket to a PTY-backed interactive shell rooted at ``path``."""
    if os.name == "nt":
        await websocket.send_json({"type": "error", "detail": "当前系统不支持 Web 终端"})
        await websocket.close()
        return
    import fcntl
    import pty
    import signal
    import struct
    import termios

    master_fd, slave_fd = pty.openpty()
    env = os.environ.copy()
    env["TERM"] = "xterm-256color"
    env["COLORTERM"] = "truecolor"
    shell = env.get("SHELL") or "/bin/bash"
    if not Path(shell).is_file():
        shell = "/bin/sh"
    proc = subprocess.Popen(
        [shell],
        stdin=slave_fd,
        stdout=slave_fd,
        stderr=slave_fd,
        cwd=str(path),
        env=env,
        preexec_fn=os.setsid,
        close_fds=True,
    )
    os.close(slave_fd)
    try:
        fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
    except OSError:
        pass

    loop = asyncio.get_running_loop()
    out_queue: "asyncio.Queue[str | None]" = asyncio.Queue()

    def _read_pty() -> None:
        try:
            while True:
                chunk = os.read(master_fd, 4096)
                if not chunk:
                    break
                loop.call_soon_threadsafe(
                    out_queue.put_nowait, chunk.decode("utf-8", "replace")
                )
        except OSError:
            pass
        finally:
            loop.call_soon_threadsafe(out_queue.put_nowait, None)

    reader = threading.Thread(target=_read_pty, daemon=True)
    reader.start()

    async def _writer() -> None:
        while True:
            chunk = await out_queue.get()
            if chunk is None:
                break
            try:
                await websocket.send_json({"type": "output", "data": chunk})
            except (WebSocketDisconnect, RuntimeError):
                break
        try:
            await websocket.send_json({"type": "closed"})
            await websocket.close()
        except (WebSocketDisconnect, RuntimeError):
            pass

    writer_task = asyncio.create_task(_writer())
    try:
        await websocket.send_json({"type": "ready", "path": str(path)})
        while True:
            message = await websocket.receive_json()
            kind = message.get("type")
            if kind == "input":
                data = str(message.get("data") or "")
                if data:
                    try:
                        os.write(master_fd, data.encode("utf-8"))
                    except OSError:
                        pass
            elif kind == "resize":
                cols = max(20, min(400, int(message.get("cols") or 80)))
                rows = max(5, min(200, int(message.get("rows") or 24)))
                try:
                    fcntl.ioctl(
                        master_fd,
                        termios.TIOCSWINSZ,
                        struct.pack("HHHH", rows, cols, 0, 0),
                    )
                except OSError:
                    pass
    except (WebSocketDisconnect, RuntimeError, ValueError, TypeError):
        pass
    finally:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except OSError:
            pass
        try:
            proc.wait(timeout=1)
        except Exception:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                pass
        try:
            os.close(master_fd)
        except OSError:
            pass
        writer_task.cancel()


@router.websocket("/notebooks/{notebook_id}/terminal/ws")
async def notebook_terminal_ws(
    websocket: WebSocket,
    notebook_id: int,
    token: str = "",
):
    """Interactive web terminal for a notebook's top-level project folder."""
    user_id = decode_token(token) if token else None
    if user_id is None:
        await websocket.close(code=4401)
        return
    with connect() as conn:
        row = conn.execute(USER_SELECT + "WHERE u.id = ?", (user_id,)).fetchone()
        if (
            row is None
            or not row["is_active"]
            or not has_permission(conn, public_user(row), ANALYSIS_PERMISSION)
        ):
            await websocket.close(code=4403)
            return
        try:
            nb, _ = _accessible_notebook(conn, notebook_id, user_id, "read")
            path, _ = _project_root_for_notebook(conn, nb["dir_id"])
        except HTTPException:
            await websocket.close(code=4403)
            return
    await websocket.accept()
    await _serve_terminal_pty(websocket, path)


@router.post("/notebooks/execute/sql")
def run_sql_cell(
    body: SqlExecRequest,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        data_source = load_visible_data_source(conn, user, body.data_source_id)
    return execute_sql(
        data_source,
        body.sql,
        body.explain,
        body.max_retries,
        body.unlimited_rows,
    )


@router.post("/notebooks/dirs", status_code=status.HTTP_201_CREATED)
def create_analysis_dir(
    body: AnalysisDirCreate,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="项目名称不能为空")
    description = body.description.strip()
    # Projects are always created at the root. Nested layouts can still arise
    # from moving existing projects, but creation itself is root-only.
    parent_id = 0
    with connect() as conn:
        unique = _unique_sibling_name(
            conn, "analysis_dirs", user["id"], "parent_id", parent_id, name
        )
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO analysis_dirs "
            "(owner_id, parent_id, name, description, sort_order, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                user["id"],
                parent_id,
                unique,
                description,
                _next_sort(conn, "analysis_dirs", user["id"], "parent_id", parent_id),
                ts,
                ts,
            ),
        )
        row = conn.execute(
            "SELECT * FROM analysis_dirs WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
    return {
        "id": row["id"],
        "parentId": row["parent_id"],
        "name": row["name"],
        "description": row["description"],
        "sortOrder": row["sort_order"],
        "archived": bool(row["archived"]),
        "pinned": bool(row["pinned"]),
    }


@router.put("/notebooks/dirs/{dir_id}")
def update_analysis_dir(
    dir_id: int,
    body: AnalysisDirUpdate,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="项目名称不能为空")
    with connect() as conn:
        row = _owned_dir(conn, dir_id, user["id"])
        if body.parent_id:
            _owned_dir(conn, body.parent_id, user["id"])
            if _dir_is_descendant(conn, dir_id, body.parent_id, user["id"]):
                raise HTTPException(status_code=400, detail="不能把项目移动到自己的子项目中")
        unique = _unique_sibling_name(
            conn,
            "analysis_dirs",
            user["id"],
            "parent_id",
            body.parent_id,
            name,
            dir_id,
        )
        sort_order = row["sort_order"] if body.sort_order is None else body.sort_order
        # Only touch the description when the caller sent one, so rename / move
        # requests (which omit it) keep the stored value.
        if body.description is None:
            conn.execute(
                "UPDATE analysis_dirs SET name = ?, parent_id = ?, sort_order = ?, "
                "updated_at = ? WHERE id = ?",
                (unique, body.parent_id, sort_order, now_iso(), dir_id),
            )
        else:
            conn.execute(
                "UPDATE analysis_dirs SET name = ?, description = ?, parent_id = ?, "
                "sort_order = ?, updated_at = ? WHERE id = ?",
                (
                    unique,
                    body.description.strip(),
                    body.parent_id,
                    sort_order,
                    now_iso(),
                    dir_id,
                ),
            )
        updated = conn.execute(
            "SELECT * FROM analysis_dirs WHERE id = ?", (dir_id,)
        ).fetchone()
    return {
        "id": updated["id"],
        "parentId": updated["parent_id"],
        "name": updated["name"],
        "description": updated["description"],
        "sortOrder": updated["sort_order"],
        "archived": bool(updated["archived"]),
        "pinned": bool(updated["pinned"]),
    }


@router.post("/notebooks/dirs/{dir_id}/pin")
def pin_analysis_dir(
    dir_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Pin a project so it stays at the top of its level in the sidebar."""
    with connect() as conn:
        _owned_dir(conn, dir_id, user["id"])
        conn.execute(
            "UPDATE analysis_dirs SET pinned = 1, updated_at = ? WHERE id = ?",
            (now_iso(), dir_id),
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notebooks/dirs/{dir_id}/unpin")
def unpin_analysis_dir(
    dir_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Remove a project's pinned state."""
    with connect() as conn:
        _owned_dir(conn, dir_id, user["id"])
        conn.execute(
            "UPDATE analysis_dirs SET pinned = 0, updated_at = ? WHERE id = ?",
            (now_iso(), dir_id),
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notebooks/dirs/{dir_id}/archive")
def archive_analysis_dir(
    dir_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Archive a project: its notebooks become read-only until unarchived."""
    with connect() as conn:
        _owned_dir(conn, dir_id, user["id"])
        conn.execute(
            "UPDATE analysis_dirs SET archived = 1, updated_at = ? WHERE id = ?",
            (now_iso(), dir_id),
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notebooks/dirs/{dir_id}/unarchive")
def unarchive_analysis_dir(
    dir_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Lift the archived state so the project becomes editable again."""
    with connect() as conn:
        _owned_dir(conn, dir_id, user["id"])
        conn.execute(
            "UPDATE analysis_dirs SET archived = 0, updated_at = ? WHERE id = ?",
            (now_iso(), dir_id),
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/notebooks/dirs/{dir_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_analysis_dir(
    dir_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Move a project (with its whole subtree) into the trash (soft delete)."""
    with connect() as conn:
        _owned_dir(conn, dir_id, user["id"])
        ts = now_iso()
        ids = _dir_subtree_ids(conn, dir_id, user["id"])
        conn.execute(
            "UPDATE analysis_dirs SET deleted_at = ?, updated_at = ? "
            f"WHERE id IN ({_placeholders(ids)}) AND owner_id = ?",
            [ts, ts, *ids, user["id"]],
        )
        conn.execute(
            "UPDATE analysis_notebooks SET deleted_at = ?, updated_at = ? "
            f"WHERE dir_id IN ({_placeholders(ids)}) AND owner_id = ?",
            [ts, ts, *ids, user["id"]],
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notebooks", status_code=status.HTTP_201_CREATED)
def create_analysis_notebook(
    body: AnalysisNotebookCreate,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="笔记名称不能为空")
    with connect() as conn:
        if body.dir_id:
            _owned_dir(conn, body.dir_id, user["id"])
            _ensure_project_editable(conn, body.dir_id, user["id"])
        unique = _unique_sibling_name(
            conn, "analysis_notebooks", user["id"], "dir_id", body.dir_id, name
        )
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO analysis_notebooks "
            "(owner_id, dir_id, name, kernel, cells, sort_order, created_at, updated_at) "
            "VALUES (?, ?, ?, '', ?, ?, ?, ?)",
            (
                user["id"],
                body.dir_id,
                unique,
                _default_cells(),
                _next_sort(conn, "analysis_notebooks", user["id"], "dir_id", body.dir_id),
                ts,
                ts,
            ),
        )
        row = conn.execute(
            "SELECT * FROM analysis_notebooks WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
    return public_notebook(row)


@router.post("/notebooks/{notebook_id}/duplicate", status_code=status.HTTP_201_CREATED)
def duplicate_analysis_notebook(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Duplicate a notebook into the caller's own space (copy permission)."""
    with connect() as conn:
        source, _ = _accessible_notebook(conn, notebook_id, user["id"], "copy")
        _ensure_notebook_editable(conn, source)
        # A shared user has no project in the owner's tree: the copy lands in
        # their own root instead. Owners keep the original project.
        target_dir = source["dir_id"] if source["owner_id"] == user["id"] else 0
        name = _unique_sibling_name(
            conn,
            "analysis_notebooks",
            user["id"],
            "dir_id",
            target_dir,
            f"{source['name']}（副本）",
        )
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO analysis_notebooks "
            "(owner_id, dir_id, name, kernel, cells, width_mode, default_data_source_id, font_size, sort_order, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                user["id"],
                target_dir,
                name,
                source["kernel"],
                source["cells"],
                source["width_mode"] or "default",
                source["default_data_source_id"],
                source["font_size"] if source["font_size"] in FONT_SIZES else 13,
                _next_sort(conn, "analysis_notebooks", user["id"], "dir_id", target_dir),
                ts,
                ts,
            ),
        )
        row = conn.execute(
            "SELECT * FROM analysis_notebooks WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
    return public_notebook(row)


@router.get("/notebooks/{notebook_id}")
def get_analysis_notebook(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        row, permission = _accessible_notebook(conn, notebook_id, user["id"], "read")
        owner = conn.execute(
            "SELECT name FROM users WHERE id = ?", (row["owner_id"],)
        ).fetchone()
    return public_notebook(
        row,
        permission=permission,
        owner_name=owner["name"] if owner else None,
    )


@router.put("/notebooks/{notebook_id}")
def save_analysis_notebook(
    notebook_id: int,
    body: AnalysisNotebookSave,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="笔记名称不能为空")
    kernel = _validate_kernel(body.kernel)
    if body.width_mode not in WIDTH_MODES:
        raise HTTPException(status_code=400, detail="宽度设置无效")
    if body.font_size not in FONT_SIZES:
        raise HTTPException(status_code=400, detail="字体大小设置无效")
    with connect() as conn:
        row, permission = _accessible_notebook(conn, notebook_id, user["id"], "edit")
        _ensure_notebook_editable(conn, row)
        unique = _unique_sibling_name(
            conn,
            "analysis_notebooks",
            row["owner_id"],
            "dir_id",
            row["dir_id"],
            name,
            notebook_id,
        )
        conn.execute(
            "UPDATE analysis_notebooks SET name = ?, kernel = ?, cells = ?, "
            "width_mode = ?, default_data_source_id = ?, font_size = ?, updated_at = ? "
            "WHERE id = ?",
            (
                unique,
                kernel,
                json.dumps(body.cells, ensure_ascii=False),
                body.width_mode,
                body.default_data_source_id,
                body.font_size,
                now_iso(),
                notebook_id,
            ),
        )
        updated = conn.execute(
            "SELECT * FROM analysis_notebooks WHERE id = ?", (notebook_id,)
        ).fetchone()
    return public_notebook(updated, permission=permission)


@router.post("/notebooks/{notebook_id}/comments")
def write_notebook_comment(
    notebook_id: int,
    body: NotebookCommentWrite,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Add or edit a comment. Read access is enough for every viewer."""
    with connect() as conn:
        row, _ = _accessible_notebook(conn, notebook_id, user["id"], "read")
        try:
            cells = json.loads(row["cells"] or "[]")
        except json.JSONDecodeError:
            cells = []
        cell = next(
            (
                item
                for item in cells
                if isinstance(item, dict) and item.get("id") == body.cell_id
            ),
            None,
        )
        if cell is None:
            raise HTTPException(status_code=404, detail="单元不存在")
        comments = cell.setdefault("comments", [])
        author = user.get("name") or user["username"]
        if body.comment_id:
            target = next(
                (item for item in comments if item.get("id") == body.comment_id), None
            )
            if target is None:
                raise HTTPException(status_code=404, detail="评论不存在")
            if target.get("author") != author and row["owner_id"] != user["id"]:
                raise HTTPException(status_code=403, detail="只能编辑自己的评论")
            target["content"] = body.content
            result = target
        else:
            result = {
                "id": uuid.uuid4().hex,
                "author": author,
                "content": body.content,
                "createdAt": _comment_stamp(),
            }
            comments.append(result)
        conn.execute(
            "UPDATE analysis_notebooks SET cells = ?, updated_at = ? WHERE id = ?",
            (json.dumps(cells, ensure_ascii=False), now_iso(), notebook_id),
        )
    return result


@router.delete(
    "/notebooks/{notebook_id}/comments", status_code=status.HTTP_204_NO_CONTENT
)
def delete_notebook_comment(
    notebook_id: int,
    body: NotebookCommentDelete,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Delete one's own comment; the notebook owner may delete any comment."""
    with connect() as conn:
        row, _ = _accessible_notebook(conn, notebook_id, user["id"], "read")
        try:
            cells = json.loads(row["cells"] or "[]")
        except json.JSONDecodeError:
            cells = []
        cell = next(
            (
                item
                for item in cells
                if isinstance(item, dict) and item.get("id") == body.cell_id
            ),
            None,
        )
        if cell is None:
            raise HTTPException(status_code=404, detail="单元不存在")
        comments = cell.get("comments") or []
        target = next(
            (item for item in comments if item.get("id") == body.comment_id), None
        )
        if target is None:
            raise HTTPException(status_code=404, detail="评论不存在")
        author = user.get("name") or user["username"]
        if target.get("author") != author and row["owner_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="只能删除自己的评论")
        cell["comments"] = [
            item for item in comments if item.get("id") != body.comment_id
        ]
        conn.execute(
            "UPDATE analysis_notebooks SET cells = ?, updated_at = ? WHERE id = ?",
            (json.dumps(cells, ensure_ascii=False), now_iso(), notebook_id),
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notebooks/{notebook_id}/move")
def move_analysis_notebook(
    notebook_id: int,
    body: AnalysisNotebookMove,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        row = _owned_notebook(conn, notebook_id, user["id"])
        _ensure_project_editable(conn, row["dir_id"], user["id"])
        if body.dir_id:
            _owned_dir(conn, body.dir_id, user["id"])
            _ensure_project_editable(conn, body.dir_id, user["id"])
        unique = _unique_sibling_name(
            conn,
            "analysis_notebooks",
            user["id"],
            "dir_id",
            body.dir_id,
            row["name"],
            notebook_id,
        )
        sort_order = row["sort_order"] if body.sort_order is None else body.sort_order
        conn.execute(
            "UPDATE analysis_notebooks SET dir_id = ?, name = ?, sort_order = ?, "
            "updated_at = ? WHERE id = ?",
            (body.dir_id, unique, sort_order, now_iso(), notebook_id),
        )
        updated = conn.execute(
            "SELECT * FROM analysis_notebooks WHERE id = ?", (notebook_id,)
        ).fetchone()
    return public_notebook(updated)


@router.delete("/notebooks/{notebook_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_analysis_notebook(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Move a notebook into the trash (soft delete, kept for 10 days)."""
    with connect() as conn:
        _accessible_notebook(conn, notebook_id, user["id"], "delete")
        conn.execute(
            "UPDATE analysis_notebooks SET deleted_at = ?, updated_at = ? "
            "WHERE id = ?",
            (now_iso(), now_iso(), notebook_id),
        )
    stop_session(notebook_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/notebooks/{notebook_id}/versions", status_code=status.HTTP_201_CREATED
)
def create_notebook_version(
    notebook_id: int,
    body: AnalysisVersionCreate,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        row, _ = _accessible_notebook(conn, notebook_id, user["id"], "edit")
        _ensure_notebook_editable(conn, row)
        version = _create_snapshot(conn, notebook_id, row, body.label.strip())
    return {"version": version, "createdAt": now_iso()}


@router.get("/notebooks/{notebook_id}/versions")
def list_notebook_versions(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        _accessible_notebook(conn, notebook_id, user["id"], "read")
        rows = conn.execute(
            "SELECT version, label, is_auto, created_at FROM analysis_versions "
            "WHERE notebook_id = ? ORDER BY version DESC",
            (notebook_id,),
        ).fetchall()
    return [
        {
            "version": row["version"],
            "label": row["label"],
            "isAuto": bool(row["is_auto"]),
            "createdAt": row["created_at"],
        }
        for row in rows
    ]


@router.post("/notebooks/{notebook_id}/versions/{version}/restore")
def restore_notebook_version(
    notebook_id: int,
    version: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        row, permission = _accessible_notebook(conn, notebook_id, user["id"], "edit")
        _ensure_notebook_editable(conn, row)
        snapshot_row = conn.execute(
            "SELECT * FROM analysis_versions WHERE notebook_id = ? AND version = ?",
            (notebook_id, version),
        ).fetchone()
        if snapshot_row is None:
            raise HTTPException(status_code=404, detail="版本快照不存在")
        _create_snapshot(
            conn,
            notebook_id,
            row,
            label=f"恢复 v{version} 前自动备份",
            is_auto=True,
        )
        snapshot = json.loads(snapshot_row["snapshot"])
        cells = snapshot.get("cells", [])
        # Older snapshots stored cells as a JSON string; normalise before saving.
        if isinstance(cells, str):
            try:
                cells = json.loads(cells)
            except json.JSONDecodeError:
                cells = []
        conn.execute(
            "UPDATE analysis_notebooks SET name = ?, kernel = ?, cells = ?, "
            "updated_at = ? WHERE id = ?",
            (
                snapshot.get("name", row["name"]),
                snapshot.get("kernel", ""),
                json.dumps(cells, ensure_ascii=False),
                now_iso(),
                notebook_id,
            ),
        )
        updated = conn.execute(
            "SELECT * FROM analysis_notebooks WHERE id = ?", (notebook_id,)
        ).fetchone()
    stop_session(notebook_id)
    return public_notebook(updated, permission=permission)


@router.delete(
    "/notebooks/{notebook_id}/versions/{version}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_notebook_version(
    notebook_id: int,
    version: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        _accessible_notebook(conn, notebook_id, user["id"], "edit")
        cursor = conn.execute(
            "DELETE FROM analysis_versions WHERE notebook_id = ? AND version = ?",
            (notebook_id, version),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="版本快照不存在")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
