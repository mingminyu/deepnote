"""REST API for the manually maintained data dictionary.

Imported at the end of ``api.py`` so the shared auth helpers are available.
Dictionary entries are shared by all users who can see the menu; write access
is controlled by action:dataDictionary:* permissions.
"""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response, status

from .api import load_visible_data_source, require
from .db import connect, now_iso
from .execution import describe_table
from .schemas import (
    DictionaryCategoryInput,
    DictionaryCategoryUpdate,
    DictionaryFieldInput,
    DictionaryTableInput,
    DescribeTableRequest,
)

router = APIRouter()
DICTIONARY_MENU = "menu:workspace.dictionary"

TABLE_SELECT = """
SELECT t.*, u.name AS owner_name,
       (SELECT COUNT(*) FROM data_dictionary_fields f WHERE f.table_id = t.id) AS field_count
FROM data_dictionary_tables t
LEFT JOIN users u ON u.id = t.owner_id
"""


def _table_public(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "databaseName": row["database_name"],
        "tableName": row["table_name"],
        "category": row["category"],
        "tableOwner": row["table_owner"],
        "description": row["description"],
        "isPartition": bool(row["is_partition"]),
        "latestPartition": row["latest_partition"],
        "earliestPartition": row["earliest_partition"],
        "ownerName": row["owner_name"] or "—",
        "fieldCount": row["field_count"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _field_public(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "fieldName": row["field_name"],
        "fieldType": row["field_type"],
        "isPrimaryKey": bool(row["is_primary_key"]),
        "isNullable": bool(row["is_nullable"]),
        "defaultValue": row["default_value"],
        "description": row["description"],
        "sortOrder": row["sort_order"],
    }


def _load_table(conn: sqlite3.Connection, table_id: int) -> dict[str, Any] | None:
    row = conn.execute(TABLE_SELECT + "WHERE t.id = ?", (table_id,)).fetchone()
    if row is None:
        return None
    fields = conn.execute(
        "SELECT * FROM data_dictionary_fields WHERE table_id = ? "
        "ORDER BY sort_order, id",
        (table_id,),
    ).fetchall()
    result = _table_public(row)
    result["fields"] = [_field_public(field) for field in fields]
    return result


def _normalize_fields(fields: list[DictionaryFieldInput]) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    seen: set[str] = set()
    for field in fields:
        name = field.field_name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="字段名不能为空")
        key = name.lower()
        if key in seen:
            raise HTTPException(status_code=400, detail=f"字段名重复：{name}")
        seen.add(key)
        normalized.append(
            {
                "field_name": name,
                "field_type": field.field_type.strip(),
                "is_primary_key": int(field.is_primary_key),
                "is_nullable": int(field.is_nullable),
                "default_value": field.default_value.strip(),
                "description": field.description.strip(),
            }
        )
    return normalized


def _replace_fields(
    conn: sqlite3.Connection, table_id: int, fields: list[dict[str, Any]]
) -> None:
    conn.execute("DELETE FROM data_dictionary_fields WHERE table_id = ?", (table_id,))
    for index, field in enumerate(fields):
        conn.execute(
            "INSERT INTO data_dictionary_fields "
            "(table_id, field_name, field_type, is_primary_key, is_nullable, "
            " default_value, description, sort_order) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                table_id,
                field["field_name"],
                field["field_type"],
                field["is_primary_key"],
                field["is_nullable"],
                field["default_value"],
                field["description"],
                index,
            ),
        )


@router.get("/data-dictionary/tables")
def list_dictionary_tables(
    search: str = "",
    database: str = "",
    category: str = "",
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> list[dict[str, Any]]:
    del user  # permission dependency already enforces access
    clauses: list[str] = []
    params: list[Any] = []
    if search.strip():
        pattern = f"%{search.strip().lower()}%"
        clauses.append(
            "(LOWER(t.database_name) LIKE ? OR LOWER(t.table_name) LIKE ? "
            "OR LOWER(t.description) LIKE ?)"
        )
        params.extend([pattern, pattern, pattern])
    if database.strip():
        clauses.append("t.database_name = ?")
        params.append(database.strip())
    if category.strip():
        clauses.append("t.category = ?")
        params.append(category.strip())
    where = "WHERE " + " AND ".join(clauses) if clauses else ""
    with connect() as conn:
        rows = conn.execute(
            TABLE_SELECT + where + " ORDER BY t.database_name, t.table_name, t.id",
            params,
        ).fetchall()
        return [_table_public(row) for row in rows]


@router.get("/data-dictionary/categories")
def list_dictionary_categories(
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> list[dict[str, Any]]:
    del user
    with connect() as conn:
        return [
            {
                "id": row["id"],
                "name": row["name"],
                "sortOrder": row["sort_order"],
            }
            for row in conn.execute(
                "SELECT id, name, sort_order FROM data_dictionary_categories "
                "ORDER BY sort_order, id"
            ).fetchall()
        ]


@router.post("/data-dictionary/categories", status_code=status.HTTP_201_CREATED)
def create_dictionary_category(
    body: DictionaryCategoryInput,
    user: dict[str, Any] = Depends(require("action:dataDictionary:create")),
) -> dict[str, Any]:
    del user
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="分类名称不能为空")
    with connect() as conn:
        try:
            cursor = conn.execute(
                "INSERT INTO data_dictionary_categories (name, sort_order, created_at) "
                "VALUES (?, ?, ?)",
                (name, body.sort_order, now_iso()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"分类「{name}」已存在")
        return {
            "id": int(cursor.lastrowid),
            "name": name,
            "sortOrder": body.sort_order,
        }


@router.put("/data-dictionary/categories/{category_id}")
def update_dictionary_category(
    category_id: int,
    body: DictionaryCategoryUpdate,
    user: dict[str, Any] = Depends(require("action:dataDictionary:edit")),
) -> dict[str, Any]:
    del user
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="分类名称不能为空")
    with connect() as conn:
        current = conn.execute(
            "SELECT id FROM data_dictionary_categories WHERE id = ?", (category_id,)
        ).fetchone()
        if current is None:
            raise HTTPException(status_code=404, detail="分类不存在")
        old = conn.execute(
            "SELECT name FROM data_dictionary_categories WHERE id = ?", (category_id,)
        ).fetchone()["name"]
        try:
            conn.execute(
                "UPDATE data_dictionary_categories SET name = ?, sort_order = ? WHERE id = ?",
                (name, body.sort_order, category_id),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"分类「{name}」已存在")
        # Keep tables referencing the old category string in sync.
        conn.execute(
            "UPDATE data_dictionary_tables SET category = ?, updated_at = ? "
            "WHERE category = ?",
            (name, now_iso(), old),
        )
        return {"id": category_id, "name": name, "sortOrder": body.sort_order}


@router.delete("/data-dictionary/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dictionary_category(
    category_id: int,
    user: dict[str, Any] = Depends(require("action:dataDictionary:delete")),
) -> Response:
    del user
    with connect() as conn:
        row = conn.execute(
            "SELECT name FROM data_dictionary_categories WHERE id = ?", (category_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="分类不存在")
        # Clear the category on tables that used it, so no dangling labels remain.
        conn.execute(
            "UPDATE data_dictionary_tables SET category = '', updated_at = ? WHERE category = ?",
            (now_iso(), row["name"]),
        )
        conn.execute("DELETE FROM data_dictionary_categories WHERE id = ?", (category_id,))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/data-dictionary/describe")
def describe_dictionary_table(
    body: DescribeTableRequest,
    user: dict[str, Any] = Depends(require("action:dataDictionary:create")),
) -> dict[str, Any]:
    """Preview a table's columns via DESCRIBE for the add-table dialog."""
    with connect() as conn:
        data_source = load_visible_data_source(conn, user, body.data_source_id)
    result = describe_table(data_source, body.database_name, body.table_name)
    if not result.get("ok"):
        raise HTTPException(status_code=400, detail=result.get("error") or "DESCRIBE 失败")
    return result


@router.get("/data-dictionary/databases")
def list_dictionary_databases(
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> list[str]:
    del user
    with connect() as conn:
        return [
            row[0]
            for row in conn.execute(
                "SELECT DISTINCT database_name FROM data_dictionary_tables "
                "ORDER BY database_name"
            ).fetchall()
        ]


@router.get("/data-dictionary/tables/{table_id}")
def get_dictionary_table(
    table_id: int,
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> dict[str, Any]:
    del user
    with connect() as conn:
        result = _load_table(conn, table_id)
    if result is None:
        raise HTTPException(status_code=404, detail="数据字典表不存在")
    return result


@router.post("/data-dictionary/tables", status_code=status.HTTP_201_CREATED)
def create_dictionary_table(
    body: DictionaryTableInput,
    user: dict[str, Any] = Depends(require("action:dataDictionary:create")),
) -> dict[str, Any]:
    database_name = body.database_name.strip()
    table_name = body.table_name.strip()
    if not database_name or not table_name:
        raise HTTPException(status_code=400, detail="库名与表名不能为空")
    fields = _normalize_fields(body.fields)
    ts = now_iso()
    with connect() as conn:
        try:
            cursor = conn.execute(
                "INSERT INTO data_dictionary_tables "
                "(database_name, table_name, category, table_owner, description, "
                "is_partition, latest_partition, earliest_partition, "
                "owner_id, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    database_name,
                    table_name,
                    body.category.strip(),
                    body.table_owner.strip(),
                    body.description.strip(),
                    int(body.is_partition),
                    body.latest_partition.strip(),
                    body.earliest_partition.strip(),
                    user["id"],
                    ts,
                    ts,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409, detail=f"库表 {database_name}.{table_name} 已存在"
            )
        table_id = int(cursor.lastrowid)
        _replace_fields(conn, table_id, fields)
        return _load_table(conn, table_id)  # type: ignore[return-value]


@router.put("/data-dictionary/tables/{table_id}")
def update_dictionary_table(
    table_id: int,
    body: DictionaryTableInput,
    user: dict[str, Any] = Depends(require("action:dataDictionary:edit")),
) -> dict[str, Any]:
    del user
    database_name = body.database_name.strip()
    table_name = body.table_name.strip()
    if not database_name or not table_name:
        raise HTTPException(status_code=400, detail="库名与表名不能为空")
    fields = _normalize_fields(body.fields)
    with connect() as conn:
        current = conn.execute(
            "SELECT id FROM data_dictionary_tables WHERE id = ?", (table_id,)
        ).fetchone()
        if current is None:
            raise HTTPException(status_code=404, detail="数据字典表不存在")
        try:
            conn.execute(
                "UPDATE data_dictionary_tables SET database_name = ?, table_name = ?, "
                "category = ?, table_owner = ?, description = ?, "
                "is_partition = ?, latest_partition = ?, earliest_partition = ?, "
                "updated_at = ? WHERE id = ?",
                (
                    database_name,
                    table_name,
                    body.category.strip(),
                    body.table_owner.strip(),
                    body.description.strip(),
                    int(body.is_partition),
                    body.latest_partition.strip(),
                    body.earliest_partition.strip(),
                    now_iso(),
                    table_id,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409, detail=f"库表 {database_name}.{table_name} 已存在"
            )
        _replace_fields(conn, table_id, fields)
        return _load_table(conn, table_id)  # type: ignore[return-value]


@router.delete("/data-dictionary/tables/{table_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dictionary_table(
    table_id: int,
    user: dict[str, Any] = Depends(require("action:dataDictionary:delete")),
) -> Response:
    del user
    with connect() as conn:
        cursor = conn.execute(
            "DELETE FROM data_dictionary_tables WHERE id = ?", (table_id,)
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="数据字典表不存在")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
