"""REST API for the analysis notebook workspace.

Imported at the end of ``api.py`` so the shared auth / data-source helpers are
already defined. Keeping these routes in their own module makes the notebook
feature (directories, notebooks, snapshots, execution) easy to maintain.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response, status

# Shared helpers are defined by api.py before this module is imported.
from .api import load_visible_data_source, require
from .db import connect, now_iso
from .execution import (
    discover_kernels,
    execute_python,
    execute_sql,
    stop_session,
)
from .schemas import (
    AnalysisDirCreate,
    AnalysisDirUpdate,
    AnalysisNotebookCreate,
    AnalysisNotebookMove,
    AnalysisNotebookSave,
    AnalysisVersionCreate,
    PythonExecRequest,
    SqlExecRequest,
)

# api.py already mounts this router under /api; no prefix here.
router = APIRouter()
ANALYSIS_PERMISSION = "menu:workspace.analysis"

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


def public_notebook(row: Any, with_cells: bool = True) -> dict[str, Any]:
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
    if kernel and kernel not in {item["id"] for item in discover_kernels()}:
        raise HTTPException(status_code=400, detail="所选内核不可用，请重新选择")
    return kernel


# Static paths must be declared before /notebooks/{notebook_id}.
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
            "SELECT id, parent_id, name, sort_order, archived, pinned FROM analysis_dirs "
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
        conn.execute("DELETE FROM analysis_notebooks WHERE id = ?", (notebook_id,))
    stop_session(notebook_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notebooks/execute/python")
def run_python_cell(
    body: PythonExecRequest,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        row = _owned_notebook(conn, body.notebook_id, user["id"])
    try:
        return execute_python(body.notebook_id, row["kernel"] or body.kernel, body.code)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/notebooks/execute/sql")
def run_sql_cell(
    body: SqlExecRequest,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        data_source = load_visible_data_source(conn, user, body.data_source_id)
    return execute_sql(data_source, body.sql, body.explain, body.max_retries)


@router.post("/notebooks/dirs", status_code=status.HTTP_201_CREATED)
def create_analysis_dir(
    body: AnalysisDirCreate,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="项目名称不能为空")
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
            "(owner_id, parent_id, name, sort_order, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (
                user["id"],
                parent_id,
                unique,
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
        conn.execute(
            "UPDATE analysis_dirs SET name = ?, parent_id = ?, sort_order = ?, "
            "updated_at = ? WHERE id = ?",
            (unique, body.parent_id, sort_order, now_iso(), dir_id),
        )
        updated = conn.execute(
            "SELECT * FROM analysis_dirs WHERE id = ?", (dir_id,)
        ).fetchone()
    return {
        "id": updated["id"],
        "parentId": updated["parent_id"],
        "name": updated["name"],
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
    """Duplicate a notebook (cells / kernel / width / default data source) into the same project."""
    with connect() as conn:
        source = _owned_notebook(conn, notebook_id, user["id"])
        if source["dir_id"]:
            _ensure_project_editable(conn, source["dir_id"], user["id"])
        name = _unique_sibling_name(
            conn,
            "analysis_notebooks",
            user["id"],
            "dir_id",
            source["dir_id"],
            f"{source['name']}（副本）",
        )
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO analysis_notebooks "
            "(owner_id, dir_id, name, kernel, cells, width_mode, default_data_source_id, font_size, sort_order, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                user["id"],
                source["dir_id"],
                name,
                source["kernel"],
                source["cells"],
                source["width_mode"] or "default",
                source["default_data_source_id"],
                source["font_size"] if source["font_size"] in FONT_SIZES else 13,
                _next_sort(conn, "analysis_notebooks", user["id"], "dir_id", source["dir_id"]),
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
        row = _owned_notebook(conn, notebook_id, user["id"])
    return public_notebook(row)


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
        row = _owned_notebook(conn, notebook_id, user["id"])
        _ensure_project_editable(conn, row["dir_id"], user["id"])
        unique = _unique_sibling_name(
            conn,
            "analysis_notebooks",
            user["id"],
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
    return public_notebook(updated)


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
        _owned_notebook(conn, notebook_id, user["id"])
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
        row = _owned_notebook(conn, notebook_id, user["id"])
        _ensure_project_editable(conn, row["dir_id"], user["id"])
        version = _create_snapshot(conn, notebook_id, row, body.label.strip())
    return {"version": version, "createdAt": now_iso()}


@router.get("/notebooks/{notebook_id}/versions")
def list_notebook_versions(
    notebook_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    with connect() as conn:
        _owned_notebook(conn, notebook_id, user["id"])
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
        row = _owned_notebook(conn, notebook_id, user["id"])
        _ensure_project_editable(conn, row["dir_id"], user["id"])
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
    return public_notebook(updated)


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
        _owned_notebook(conn, notebook_id, user["id"])
        cursor = conn.execute(
            "DELETE FROM analysis_versions WHERE notebook_id = ? AND version = ?",
            (notebook_id, version),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="版本快照不存在")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
