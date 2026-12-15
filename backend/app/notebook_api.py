"""REST API for the analysis notebook workspace.

Imported at the end of ``api.py`` so the shared auth / data-source helpers are
already defined. Keeping these routes in their own module makes the notebook
feature (directories, notebooks, snapshots, execution) easy to maintain.
"""

from __future__ import annotations

import json
import uuid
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


def _owned_dir(conn, dir_id: int, user_id: int) -> Any:
    row = conn.execute(
        "SELECT * FROM analysis_dirs WHERE id = ? AND owner_id = ?",
        (dir_id, user_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="目录不存在")
    return row


def _owned_notebook(conn, notebook_id: int, user_id: int) -> Any:
    row = conn.execute(
        "SELECT * FROM analysis_notebooks WHERE id = ? AND owner_id = ?",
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
            "AND name = ?"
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
        dirs = conn.execute(
            "SELECT id, parent_id, name, sort_order FROM analysis_dirs "
            "WHERE owner_id = ? ORDER BY parent_id, sort_order, id",
            (user["id"],),
        ).fetchall()
        notebooks = conn.execute(
            "SELECT id, dir_id, name, kernel, sort_order, updated_at "
            "FROM analysis_notebooks WHERE owner_id = ? "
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
        raise HTTPException(status_code=400, detail="目录名称不能为空")
    with connect() as conn:
        if body.parent_id:
            _owned_dir(conn, body.parent_id, user["id"])
        unique = _unique_sibling_name(
            conn, "analysis_dirs", user["id"], "parent_id", body.parent_id, name
        )
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO analysis_dirs "
            "(owner_id, parent_id, name, sort_order, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (
                user["id"],
                body.parent_id,
                unique,
                _next_sort(conn, "analysis_dirs", user["id"], "parent_id", body.parent_id),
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
    }


@router.put("/notebooks/dirs/{dir_id}")
def update_analysis_dir(
    dir_id: int,
    body: AnalysisDirUpdate,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="目录名称不能为空")
    with connect() as conn:
        row = _owned_dir(conn, dir_id, user["id"])
        if body.parent_id:
            _owned_dir(conn, body.parent_id, user["id"])
            if _dir_is_descendant(conn, dir_id, body.parent_id, user["id"]):
                raise HTTPException(status_code=400, detail="不能把目录移动到自己的子目录中")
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
    }


@router.delete("/notebooks/dirs/{dir_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_analysis_dir(
    dir_id: int,
    user: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Delete a folder while lifting its children and notebooks to its parent."""
    with connect() as conn:
        row = _owned_dir(conn, dir_id, user["id"])
        parent_id = row["parent_id"]
        ts = now_iso()
        for child in conn.execute(
            "SELECT * FROM analysis_dirs WHERE parent_id = ? AND owner_id = ?",
            (dir_id, user["id"]),
        ).fetchall():
            lifted = _unique_sibling_name(
                conn,
                "analysis_dirs",
                user["id"],
                "parent_id",
                parent_id,
                child["name"],
                child["id"],
            )
            conn.execute(
                "UPDATE analysis_dirs SET parent_id = ?, name = ?, updated_at = ? "
                "WHERE id = ?",
                (parent_id, lifted, ts, child["id"]),
            )
        for notebook in conn.execute(
            "SELECT * FROM analysis_notebooks WHERE dir_id = ? AND owner_id = ?",
            (dir_id, user["id"]),
        ).fetchall():
            lifted = _unique_sibling_name(
                conn,
                "analysis_notebooks",
                user["id"],
                "dir_id",
                parent_id,
                notebook["name"],
                notebook["id"],
            )
            conn.execute(
                "UPDATE analysis_notebooks SET dir_id = ?, name = ?, updated_at = ? "
                "WHERE id = ?",
                (parent_id, lifted, ts, notebook["id"]),
            )
        conn.execute("DELETE FROM analysis_dirs WHERE id = ?", (dir_id,))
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
    with connect() as conn:
        row = _owned_notebook(conn, notebook_id, user["id"])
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
            "updated_at = ? WHERE id = ?",
            (
                unique,
                kernel,
                json.dumps(body.cells, ensure_ascii=False),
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
        if body.dir_id:
            _owned_dir(conn, body.dir_id, user["id"])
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
    with connect() as conn:
        _owned_notebook(conn, notebook_id, user["id"])
        conn.execute(
            "DELETE FROM analysis_versions WHERE notebook_id = ?", (notebook_id,)
        )
        conn.execute("DELETE FROM analysis_notebooks WHERE id = ?", (notebook_id,))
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
