"""Notebook template marketplace.

Routes are mounted at the end of ``api.py``; this router intentionally has no
``/api`` prefix.  Static paths (``/notebook-templates/meta``) are declared
before ``/notebook-templates/{template_id}`` so FastAPI does not treat them as
an integer path parameter.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from .api import is_admin, require
from .db import connect, now_iso
from .notebook_api import (
    ANALYSIS_PERMISSION,
    FONT_SIZES,
    _accessible_notebook,
    _ensure_project_editable,
    _next_sort,
    _owned_dir,
    _unique_sibling_name,
    public_notebook,
)

router = APIRouter()

VIEW_PERM = "action:notebookTemplates:view"
CREATE_PERM = "action:notebookTemplates:create"
DELETE_PERM = "action:notebookTemplates:delete"

VALID_LANGUAGES = {"python", "sql", "markdown", "media"}
_CELL_OPTIONAL_FIELDS = (
    "unlimitedRows",
    "highlightLines",
    "tags",
    "aiGenerated",
    "mediaKind",
    "mediaSource",
    "mediaName",
    "mediaSize",
    "startedAt",
    "durationMs",
)


class TemplateCreatePayload(BaseModel):
    sourceNotebookId: int
    title: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=500)
    category: str = Field(default="通用", max_length=60)
    tags: list[str] = Field(default_factory=list)


class TemplateUsePayload(BaseModel):
    name: str = Field(default="", max_length=120)
    dirId: int = 0


def _parse_tags(raw: str | None) -> list[str]:
    try:
        value = json.loads(raw or "[]")
    except json.JSONDecodeError:
        return []
    return value if isinstance(value, list) else []


def _normalize_tags(tags: list[str]) -> list[str]:
    result: list[str] = []
    for tag in tags:
        clean = str(tag).strip()[:20]
        if clean and clean not in result:
            result.append(clean)
        if len(result) >= 8:
            break
    return result


def _clean_cells(raw: str | None, regenerate_ids: bool = True) -> list[dict[str, Any]]:
    """Return a portable cell snapshot without execution output or comments."""
    try:
        cells = json.loads(raw or "[]")
    except json.JSONDecodeError:
        cells = []
    if not isinstance(cells, list):
        return []
    cleaned: list[dict[str, Any]] = []
    for cell in cells:
        if not isinstance(cell, dict):
            continue
        language = str(cell.get("language") or "python")
        if language not in VALID_LANGUAGES:
            language = "python"
        item: dict[str, Any] = {
            "id": uuid.uuid4().hex if regenerate_ids else str(cell.get("id") or uuid.uuid4().hex),
            "language": language,
            "source": str(cell.get("source") or ""),
            "explain": bool(cell.get("explain", True)),
            "dataSourceId": int(cell.get("dataSourceId") or 0),
            "outputs": [],
            "executionCount": None,
            "sqlResult": None,
            "comments": [],
        }
        for key in _CELL_OPTIONAL_FIELDS:
            if key in cell and cell[key] is not None:
                item[key] = cell[key]
        cleaned.append(item)
    return cleaned


def public_template(
    row: Any,
    user: dict[str, Any],
    creator_name: str = "",
    with_cells: bool = False,
) -> dict[str, Any]:
    return {
        "id": row["id"],
        "title": row["title"],
        "description": row["description"],
        "category": row["category"],
        "tags": _parse_tags(row["tags"]),
        "ownerId": row["owner_id"],
        "creatorName": creator_name,
        "sourceNotebookId": row["source_notebook_id"],
        "sourceNotebookName": row["source_notebook_name"],
        "cellCount": row["cell_count"],
        "usageCount": row["usage_count"],
        "kernel": row["kernel"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "canManage": row["owner_id"] == user["id"] or is_admin(user),
        **({"cells": _clean_cells(row["cells"], regenerate_ids=False)} if with_cells else {}),
    }


def _get_template(conn, template_id: int) -> Any:
    row = conn.execute(
        "SELECT * FROM notebook_templates WHERE id = ? AND deleted_at IS NULL",
        (template_id,),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="模板不存在")
    return row


@router.get("/notebook-templates/meta")
def get_template_meta(
    q: str = Query(default=""),
    category: str = Query(default=""),
    mine: bool = Query(default=False),
    user: dict[str, Any] = Depends(require(VIEW_PERM)),
):
    clauses = ["deleted_at IS NULL"]
    params: list[Any] = []
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(title LIKE ? OR description LIKE ? OR category LIKE ? OR tags LIKE ?)")
        params.extend([like, like, like, like])
    if category and category != "all":
        clauses.append("category = ?")
        params.append(category)
    if mine:
        clauses.append("owner_id = ?")
        params.append(user["id"])
    where = " AND ".join(clauses)
    with connect() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) FROM notebook_templates WHERE {where}", params
        ).fetchone()[0]
        my_count = conn.execute(
            "SELECT COUNT(*) FROM notebook_templates WHERE deleted_at IS NULL AND owner_id = ?",
            (user["id"],),
        ).fetchone()[0]
        categories = conn.execute(
            "SELECT category, COUNT(*) AS count FROM notebook_templates "
            "WHERE deleted_at IS NULL GROUP BY category ORDER BY count DESC, category"
        ).fetchall()
    return {
        "total": total,
        "myCount": my_count,
        "categories": [{"name": r["category"], "count": r["count"]} for r in categories],
    }


@router.get("/notebook-templates")
def list_templates(
    q: str = Query(default=""),
    category: str = Query(default=""),
    mine: bool = Query(default=False),
    user: dict[str, Any] = Depends(require(VIEW_PERM)),
):
    clauses = ["t.deleted_at IS NULL"]
    params: list[Any] = []
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append(
            "(t.title LIKE ? OR t.description LIKE ? OR t.category LIKE ? OR t.tags LIKE ?)"
        )
        params.extend([like, like, like, like])
    if category and category != "all":
        clauses.append("t.category = ?")
        params.append(category)
    if mine:
        clauses.append("t.owner_id = ?")
        params.append(user["id"])
    with connect() as conn:
        rows = conn.execute(
            "SELECT t.*, COALESCE(u.name, u.username, '') AS creator_name "
            "FROM notebook_templates t LEFT JOIN users u ON u.id = t.owner_id "
            "WHERE " + " AND ".join(clauses) + " ORDER BY t.usage_count DESC, t.updated_at DESC, t.id DESC",
            params,
        ).fetchall()
        return {
            "items": [
                public_template(row, user, row["creator_name"] or "")
                for row in rows
            ]
        }


@router.post("/notebook-templates", status_code=status.HTTP_201_CREATED)
def create_template(
    payload: TemplateCreatePayload,
    user: dict[str, Any] = Depends(require(CREATE_PERM)),
):
    with connect() as conn:
        source, _ = _accessible_notebook(conn, payload.sourceNotebookId, user["id"], "read")
        cells = _clean_cells(source["cells"], regenerate_ids=True)
        if not cells:
            raise HTTPException(status_code=400, detail="该笔记没有可上传的单元")
        title = payload.title.strip() or source["name"]
        category = payload.category.strip() or "通用"
        tags = _normalize_tags(payload.tags)
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO notebook_templates "
            "(title, description, category, tags, owner_id, source_notebook_id, "
            " source_notebook_name, cells, cell_count, kernel, width_mode, "
            " default_data_source_id, font_size, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                title,
                payload.description.strip(),
                category,
                json.dumps(tags, ensure_ascii=False),
                user["id"],
                source["id"],
                source["name"],
                json.dumps(cells, ensure_ascii=False),
                len(cells),
                source["kernel"] or "python3",
                source["width_mode"] or "default",
                source["default_data_source_id"],
                source["font_size"] if source["font_size"] in FONT_SIZES else 13,
                ts,
                ts,
            ),
        )
        row = _get_template(conn, int(cursor.lastrowid))
        creator = conn.execute(
            "SELECT COALESCE(name, username, '') AS creator_name FROM users WHERE id = ?",
            (user["id"],),
        ).fetchone()
    return public_template(row, user, creator["creator_name"] if creator else "", with_cells=True)


@router.get("/notebook-templates/{template_id}")
def get_template(
    template_id: int,
    user: dict[str, Any] = Depends(require(VIEW_PERM)),
):
    with connect() as conn:
        row = _get_template(conn, template_id)
        creator = conn.execute(
            "SELECT COALESCE(name, username, '') AS creator_name FROM users WHERE id = ?",
            (row["owner_id"],),
        ).fetchone()
    return public_template(row, user, creator["creator_name"] if creator else "", with_cells=True)


@router.post("/notebook-templates/{template_id}/use", status_code=status.HTTP_201_CREATED)
def use_template(
    template_id: int,
    payload: TemplateUsePayload,
    user: dict[str, Any] = Depends(require(VIEW_PERM)),
    _analysis: dict[str, Any] = Depends(require(ANALYSIS_PERMISSION)),
):
    """Create a new notebook owned by the caller from a template snapshot."""
    with connect() as conn:
        template = _get_template(conn, template_id)
        dir_id = payload.dirId
        if dir_id:
            _owned_dir(conn, dir_id, user["id"])
            _ensure_project_editable(conn, dir_id, user["id"])
        name = (payload.name or template["title"]).strip() or "未命名笔记"
        unique = _unique_sibling_name(
            conn, "analysis_notebooks", user["id"], "dir_id", dir_id, name
        )
        cells = _clean_cells(template["cells"], regenerate_ids=True)
        if not cells:
            raise HTTPException(status_code=400, detail="模板内容为空，无法创建笔记")
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO analysis_notebooks "
            "(owner_id, dir_id, name, kernel, cells, width_mode, default_data_source_id, "
            " font_size, sort_order, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                user["id"],
                dir_id,
                unique,
                template["kernel"] or "python3",
                json.dumps(cells, ensure_ascii=False),
                template["width_mode"] or "default",
                template["default_data_source_id"],
                template["font_size"] if template["font_size"] in FONT_SIZES else 13,
                _next_sort(conn, "analysis_notebooks", user["id"], "dir_id", dir_id),
                ts,
                ts,
            ),
        )
        conn.execute(
            "UPDATE notebook_templates SET usage_count = usage_count + 1 WHERE id = ?",
            (template_id,),
        )
        row = conn.execute(
            "SELECT * FROM analysis_notebooks WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
    return public_notebook(row)


@router.delete("/notebook-templates/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_template(
    template_id: int,
    user: dict[str, Any] = Depends(require(DELETE_PERM)),
):
    with connect() as conn:
        row = _get_template(conn, template_id)
        if row["owner_id"] != user["id"] and not is_admin(user):
            raise HTTPException(status_code=403, detail="只能删除自己上传的模板")
        conn.execute(
            "UPDATE notebook_templates SET deleted_at = ? WHERE id = ?",
            (now_iso(), template_id),
        )
