"""REST API for the manually maintained data dictionary.

Imported at the end of ``api.py`` so the shared auth helpers are available.
Dictionary entries are shared by all users who can see the menu; write access
is controlled by action:dataDictionary:* permissions.
"""

from __future__ import annotations

import re
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response, status

from .api import current_user, load_visible_data_source, require
from .db import connect, now_iso
from .execution import describe_table, show_partitions
from .schemas import (
    DictionaryCategoryInput,
    DictionaryCategoryReorder,
    DictionaryCategoryUpdate,
    DictionaryCommentInput,
    DictionaryDatabaseConfigUpdate,
    DictionaryFieldInput,
    DictionaryFieldPatch,
    DictionaryTableImport,
    DictionaryTableInput,
    DictionaryTablePatch,
    DescribeTableRequest,
    RefreshPartitionsRequest,
    ShowPartitionsRequest,
)

router = APIRouter()
DICTIONARY_MENU = "menu:workspace.dictionary"
# Unquoted Hive / Impala identifier: word characters only. Hive allows names
# that start with a digit (e.g. 360_byout_of_income_rights), so no leading-letter rule.
IDENTIFIER_RE = re.compile(r"^[A-Za-z0-9_]+$")

TABLE_SELECT = """
SELECT t.*, u.name AS owner_name,
       (SELECT COUNT(*) FROM data_dictionary_fields f WHERE f.table_id = t.id) AS field_count,
       (SELECT COUNT(*) FROM data_dictionary_comments c WHERE c.table_id = t.id) AS comment_count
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
        "partitionCount": row["partition_count"],
        "latestPartition": row["latest_partition"],
        "earliestPartition": row["earliest_partition"],
        "defaultDataSourceId": row["default_data_source_id"],
        "isDeprecated": bool(row["is_deprecated"]),
        "ownerName": row["owner_name"] or "—",
        "fieldCount": row["field_count"],
        "commentCount": row["comment_count"],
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
        "isRelated": bool(row["is_related"]),
        "remark": row["remark"],
        "sortOrder": row["sort_order"],
    }


def _comment_public(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "tableId": row["table_id"],
        "userId": row["user_id"],
        "category": row["category"],
        "content": row["content"],
        "authorName": row["author_name"] or "已注销用户",
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


COMMENT_SELECT = """
SELECT c.*, u.name AS author_name
FROM data_dictionary_comments c
LEFT JOIN users u ON u.id = c.user_id
"""


def _is_favorite(conn: sqlite3.Connection, table_id: int, user_id: int) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM data_dictionary_favorites "
            "WHERE table_id = ? AND user_id = ?",
            (table_id, user_id),
        ).fetchone()
        is not None
    )


def _load_table(
    conn: sqlite3.Connection, table_id: int, user_id: int | None = None
) -> dict[str, Any] | None:
    row = conn.execute(TABLE_SELECT + "WHERE t.id = ?", (table_id,)).fetchone()
    if row is None:
        return None
    fields = conn.execute(
        "SELECT * FROM data_dictionary_fields WHERE table_id = ? "
        "ORDER BY sort_order, id",
        (table_id,),
    ).fetchall()
    partition_rows = conn.execute(
        "SELECT * FROM data_dictionary_partitions WHERE table_id = ? "
        "ORDER BY sort_order, id",
        (table_id,),
    ).fetchall()
    result = _table_public(row)
    result["isFavorite"] = (
        _is_favorite(conn, table_id, user_id) if user_id is not None else False
    )
    result["fields"] = [_field_public(field) for field in fields]
    result["partitions"] = [
        {
            "name": item["partition_name"],
            "rowCount": item["row_count"],
        }
        for item in partition_rows
    ]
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
                "is_related": int(field.is_related),
                "remark": field.remark.strip(),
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
            " default_value, description, is_related, remark, sort_order) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                table_id,
                field["field_name"],
                field["field_type"],
                field["is_primary_key"],
                field["is_nullable"],
                field["default_value"],
                field["description"],
                field["is_related"],
                field["remark"],
                index,
            ),
        )


def _replace_partitions(
    conn: sqlite3.Connection, table_id: int, partitions: list[Any]
) -> None:
    conn.execute("DELETE FROM data_dictionary_partitions WHERE table_id = ?", (table_id,))
    for index, item in enumerate(partitions):
        conn.execute(
            "INSERT INTO data_dictionary_partitions "
            "(table_id, partition_name, row_count, sort_order) VALUES (?, ?, ?, ?)",
            (table_id, item.partition_name.strip(), item.row_count, index),
        )


@router.get("/data-dictionary/tables")
def list_dictionary_tables(
    search: str = "",
    database: str = "",
    category: str = "",
    favorite: bool = False,
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if favorite:
        clauses.append(
            "EXISTS (SELECT 1 FROM data_dictionary_favorites fav "
            "WHERE fav.table_id = t.id AND fav.user_id = ?)"
        )
        params.append(user["id"])
    if search.strip():
        pattern = f"%{search.strip().lower()}%"
        clauses.append(
            "(LOWER(t.database_name) LIKE ? OR LOWER(t.table_name) LIKE ? "
            "OR LOWER(t.description) LIKE ? "
            "OR LOWER(t.database_name || '.' || t.table_name) LIKE ?)"
        )
        params.extend([pattern, pattern, pattern, pattern])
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
        favorite_ids = {
            row["table_id"]
            for row in conn.execute(
                "SELECT table_id FROM data_dictionary_favorites WHERE user_id = ?",
                (user["id"],),
            ).fetchall()
        }
        return [
            {**_table_public(row), "isFavorite": row["id"] in favorite_ids}
            for row in rows
        ]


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


@router.put("/data-dictionary/categories/reorder")
def reorder_dictionary_categories(
    body: DictionaryCategoryReorder,
    user: dict[str, Any] = Depends(require("action:dataDictionary:edit")),
) -> list[dict[str, Any]]:
    """Persist a drag-and-drop category order (full replacement by ids)."""
    del user
    ids = [int(i) for i in dict.fromkeys(body.ids) if int(i) > 0]
    if not ids:
        raise HTTPException(status_code=400, detail="排序 ID 列表不能为空")
    with connect() as conn:
        known = {
            row["id"]
            for row in conn.execute("SELECT id FROM data_dictionary_categories").fetchall()
        }
        missing = [i for i in ids if i not in known]
        if missing:
            raise HTTPException(
                status_code=409,
                detail="分类列表已发生变化，请刷新弹窗后重新排序",
            )
        for index, category_id in enumerate(ids):
            conn.execute(
                "UPDATE data_dictionary_categories SET sort_order = ? WHERE id = ?",
                (index, category_id),
            )
        return [
            {"id": row["id"], "name": row["name"], "sortOrder": row["sort_order"]}
            for row in conn.execute(
                "SELECT id, name, sort_order FROM data_dictionary_categories "
                "ORDER BY sort_order, id"
            ).fetchall()
        ]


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


@router.post("/data-dictionary/show-partitions")
def show_dictionary_partitions(
    body: ShowPartitionsRequest,
    user: dict[str, Any] = Depends(require("action:dataDictionary:create")),
) -> dict[str, Any]:
    """Preview `SHOW PARTITIONS` results for the add/edit dialog."""
    with connect() as conn:
        data_source = load_visible_data_source(conn, user, body.data_source_id)
    result = show_partitions(data_source, body.database_name, body.table_name)
    if not result.get("ok"):
        raise HTTPException(status_code=400, detail=result.get("error") or "SHOW PARTITIONS 失败")
    return result


@router.post("/data-dictionary/tables/{table_id}/favorite")
def toggle_dictionary_favorite(
    table_id: int,
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> dict[str, Any]:
    """Toggle the current user's favorite flag on a dictionary table."""
    with connect() as conn:
        exists = conn.execute(
            "SELECT 1 FROM data_dictionary_tables WHERE id = ?", (table_id,)
        ).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="数据字典表不存在")
        current = conn.execute(
            "SELECT id FROM data_dictionary_favorites "
            "WHERE table_id = ? AND user_id = ?",
            (table_id, user["id"]),
        ).fetchone()
        if current is None:
            conn.execute(
                "INSERT INTO data_dictionary_favorites (table_id, user_id, created_at) "
                "VALUES (?, ?, ?)",
                (table_id, user["id"], now_iso()),
            )
            return {"isFavorite": True}
        conn.execute(
            "DELETE FROM data_dictionary_favorites WHERE id = ?", (current["id"],)
        )
        return {"isFavorite": False}


@router.post("/data-dictionary/tables/{table_id}/refresh-partitions")
def refresh_dictionary_partitions(
    table_id: int,
    body: RefreshPartitionsRequest,
    user: dict[str, Any] = Depends(require("action:dataDictionary:edit")),
) -> dict[str, Any]:
    """Re-run SHOW PARTITIONS for a saved table and persist fresh partition data."""
    with connect() as conn:
        row = conn.execute(
            "SELECT database_name, table_name FROM data_dictionary_tables WHERE id = ?",
            (table_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="数据字典表不存在")
        data_source = load_visible_data_source(conn, user, body.data_source_id)
    result = show_partitions(data_source, row["database_name"], row["table_name"])
    if not result.get("ok"):
        raise HTTPException(status_code=400, detail=result.get("error") or "SHOW PARTITIONS 失败")
    with connect() as conn:
        conn.execute(
            "UPDATE data_dictionary_tables SET is_partition = ?, partition_count = ?, "
            "latest_partition = ?, earliest_partition = ?, updated_at = ? WHERE id = ?",
            (
                int(result["isPartition"]),
                result["partitionCount"],
                result["latestPartition"],
                result["earliestPartition"],
                now_iso(),
                table_id,
            ),
        )
        conn.execute(
            "DELETE FROM data_dictionary_partitions WHERE table_id = ?", (table_id,)
        )
        for index, item in enumerate(result["partitions"]):
            conn.execute(
                "INSERT INTO data_dictionary_partitions "
                "(table_id, partition_name, row_count, sort_order) VALUES (?, ?, ?, ?)",
                (table_id, item["name"], item["rowCount"], index),
            )
        refreshed = _load_table(conn, table_id, user["id"])
    if refreshed is None:
        raise HTTPException(status_code=404, detail="数据字典表不存在")
    if result.get("countError"):
        refreshed["countError"] = result["countError"]
    return refreshed


@router.post("/data-dictionary/tables/{table_id}/fetch-info")
def fetch_dictionary_table_info(
    table_id: int,
    body: RefreshPartitionsRequest,
    user: dict[str, Any] = Depends(require("action:dataDictionary:edit")),
) -> dict[str, Any]:
    """Re-read a saved table from the warehouse and persist everything.

    Runs DESCRIBE + SHOW PARTITIONS in one call (used by the list's
    「获取表信息」 action). Fields are merged by name so locally maintained
    attributes (primary key, nullable, related flag, remark, default value)
    survive the refresh; the column type follows the warehouse and the comment
    is taken from the warehouse only when it is non-empty. Columns dropped
    from the warehouse are removed; new columns are appended with defaults.
    Table comment / owner are only filled when currently empty (they are
    usually business-curated, unlike the technical owner the warehouse reports).
    """
    with connect() as conn:
        row = conn.execute(
            "SELECT database_name, table_name FROM data_dictionary_tables WHERE id = ?",
            (table_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="数据字典表不存在")
        data_source = load_visible_data_source(conn, user, body.data_source_id)
        existing_fields = conn.execute(
            "SELECT * FROM data_dictionary_fields WHERE table_id = ? ORDER BY sort_order, id",
            (table_id,),
        ).fetchall()
        local_by_name = {item["field_name"].lower(): item for item in existing_fields}

    described = describe_table(data_source, row["database_name"], row["table_name"])
    if not described.get("ok"):
        raise HTTPException(status_code=400, detail=described.get("error") or "DESCRIBE 失败")
    partition_info = show_partitions(data_source, row["database_name"], row["table_name"])
    if not partition_info.get("ok"):
        raise HTTPException(
            status_code=400, detail=partition_info.get("error") or "SHOW PARTITIONS 失败"
        )

    merged: list[dict[str, Any]] = []
    for field in described["fields"]:
        if field.get("is_partition"):
            continue
        name = str(field["field_name"]).strip()
        if not name:
            continue
        local = local_by_name.get(name.lower())
        comment = str(field.get("description") or "").strip()
        merged.append(
            {
                "field_name": name,
                "field_type": str(field.get("field_type") or "").strip(),
                "is_primary_key": local["is_primary_key"] if local else 0,
                "is_nullable": local["is_nullable"] if local else 1,
                "default_value": local["default_value"] if local else "",
                "description": comment or (local["description"] if local else ""),
                "is_related": local["is_related"] if local else 0,
                "remark": local["remark"] if local else "",
            }
        )

    with connect() as conn:
        current = conn.execute(
            "SELECT description, table_owner FROM data_dictionary_tables WHERE id = ?",
            (table_id,),
        ).fetchone()
        if current is None:
            raise HTTPException(status_code=404, detail="数据字典表不存在")
        # Table comment / owner are often business-curated (e.g. 属主 = 「信贷组」),
        # while the warehouse reports a technical account: only fill when empty.
        # 例外（2026-12-30）：旧版 DDL 提取 BUG 会把「第一个字段的注释」存成表说明——
        # 当存量描述恰好等于某个字段注释且与数仓表注释不一致时，判定为 BUG 残留并覆盖。
        curated_description = current["description"] or ""
        warehouse_description = (described.get("description") or "").strip()
        field_comments = {item["description"] for item in merged if item["description"]}
        if (
            curated_description
            and curated_description in field_comments
            and curated_description != warehouse_description
        ):
            curated_description = warehouse_description
        conn.execute(
            "UPDATE data_dictionary_tables SET description = ?, table_owner = ?, "
            "is_partition = ?, partition_count = ?, latest_partition = ?, "
            "earliest_partition = ?, default_data_source_id = ?, updated_at = ? "
            "WHERE id = ?",
            (
                curated_description,
                current["table_owner"] or described.get("owner") or "",
                int(partition_info["isPartition"]),
                partition_info["partitionCount"],
                partition_info["latestPartition"],
                partition_info["earliestPartition"],
                body.data_source_id,
                now_iso(),
                table_id,
            ),
        )
        _replace_fields(conn, table_id, merged)
        conn.execute(
            "DELETE FROM data_dictionary_partitions WHERE table_id = ?", (table_id,)
        )
        for index, item in enumerate(partition_info["partitions"]):
            conn.execute(
                "INSERT INTO data_dictionary_partitions "
                "(table_id, partition_name, row_count, sort_order) VALUES (?, ?, ?, ?)",
                (table_id, item["name"], item["rowCount"], index),
            )
        result = _load_table(conn, table_id, user["id"])
    if result is None:
        raise HTTPException(status_code=404, detail="数据字典表不存在")
    if partition_info.get("countError"):
        result["countError"] = partition_info["countError"]
    return result


# --------------------------------------------------------------------------- #
# Dictionary database allow-list (for the SQL-cell "添加到数据字典" shortcut)
# --------------------------------------------------------------------------- #
def _configured_databases(conn: sqlite3.Connection) -> list[str]:
    return [
        row["name"]
        for row in conn.execute(
            "SELECT name FROM data_dictionary_databases ORDER BY sort_order, id"
        ).fetchall()
    ]


@router.get("/data-dictionary/databases/config")
def get_dictionary_database_config(
    user: dict[str, Any] = Depends(current_user),
) -> dict[str, Any]:
    """Login-only read: the SQL cell needs the list to decide whether the
    right-click item applies, regardless of dictionary permissions."""
    with connect() as conn:
        return {"databases": _configured_databases(conn)}


@router.put("/data-dictionary/databases/config")
def update_dictionary_database_config(
    body: DictionaryDatabaseConfigUpdate,
    user: dict[str, Any] = Depends(require("action:dataDictionary:edit")),
) -> dict[str, Any]:
    names: list[str] = []
    seen: set[str] = set()
    for raw in body.databases:
        name = raw.strip().strip("`").lower()
        if not name:
            continue
        if not IDENTIFIER_RE.match(name):
            raise HTTPException(status_code=400, detail=f"库名不合法：{raw.strip()}")
        if name in seen:
            continue
        seen.add(name)
        names.append(name)
    ts = now_iso()
    with connect() as conn:
        conn.execute("DELETE FROM data_dictionary_databases")
        conn.executemany(
            "INSERT INTO data_dictionary_databases (name, sort_order, created_at, updated_at) "
            "VALUES (?, ?, ?, ?)",
            [(name, index, ts, ts) for index, name in enumerate(names)],
        )
    return {"databases": names}


@router.get("/data-dictionary/completion")
def dictionary_completion_metadata(
    user: dict[str, Any] = Depends(current_user),
) -> dict[str, Any]:
    """Lightweight table/field metadata index for SQL auto-completion.

    Login-only (the SQL cell is available regardless of dictionary menu
    permissions; completion just degrades gracefully when the dictionary is
    empty). Returns every dictionary table with its fields so the editor can
    suggest 库.表 / table / column names in one payload.
    """
    with connect() as conn:
        table_rows = conn.execute(
            "SELECT id, database_name, table_name, category, description, "
            "is_partition, partition_count "
            "FROM data_dictionary_tables ORDER BY database_name, table_name"
        ).fetchall()
        field_rows = conn.execute(
            "SELECT table_id, field_name, field_type, description "
            "FROM data_dictionary_fields ORDER BY sort_order, id"
        ).fetchall()

    fields_by_table: dict[int, list[dict[str, str]]] = {}
    for field in field_rows:
        fields_by_table.setdefault(field["table_id"], []).append(
            {
                "name": field["field_name"],
                "type": field["field_type"],
                "comment": field["description"],
            }
        )
    return {
        "tables": [
            {
                "database": row["database_name"],
                "table": row["table_name"],
                "qualified": f"{row['database_name']}.{row['table_name']}",
                "category": row["category"],
                "description": row["description"],
                "isPartition": bool(row["is_partition"]),
                "partitionCount": row["partition_count"],
                "fields": fields_by_table.get(row["id"], []),
            }
            for row in table_rows
        ]
    }


@router.post("/data-dictionary/tables/import", status_code=status.HTTP_201_CREATED)
def import_dictionary_table(
    body: DictionaryTableImport,
    user: dict[str, Any] = Depends(require("action:dataDictionary:create")),
) -> dict[str, Any]:
    """Import a warehouse table into the dictionary in one call.

    Runs DESCRIBE + SHOW PARTITIONS on the warehouse, then creates the entry
    with fields / partitions / table comment / owner taken from the warehouse.
    Only databases on the configured allow-list can be imported this way (the
    SQL-cell shortcut is offered for those databases only).
    """
    database_name = body.database_name.strip().strip("`")
    table_name = body.table_name.strip().strip("`")
    if not database_name or not table_name:
        raise HTTPException(status_code=400, detail="库名与表名不能为空")
    for value in (database_name, table_name):
        if not IDENTIFIER_RE.match(value):
            raise HTTPException(status_code=400, detail=f"非法标识符：{value}")
    with connect() as conn:
        allowed = {name.lower() for name in _configured_databases(conn)}
        if database_name.lower() not in allowed:
            raise HTTPException(
                status_code=400,
                detail=f"库 {database_name} 未配置为数据字典可导入库，请先在数据字典「字典库配置」中添加",
            )
        exists = conn.execute(
            "SELECT 1 FROM data_dictionary_tables WHERE database_name = ? AND table_name = ?",
            (database_name, table_name),
        ).fetchone()
        if exists:
            raise HTTPException(
                status_code=409, detail=f"库表 {database_name}.{table_name} 已存在于数据字典"
            )
        data_source = load_visible_data_source(conn, user, body.data_source_id)

    described = describe_table(data_source, database_name, table_name)
    if not described.get("ok"):
        raise HTTPException(status_code=400, detail=described.get("error") or "DESCRIBE 失败")
    partition_info = show_partitions(data_source, database_name, table_name)
    if not partition_info.get("ok"):
        raise HTTPException(
            status_code=400, detail=partition_info.get("error") or "SHOW PARTITIONS 失败"
        )

    fields = [
        {
            "field_name": str(field["field_name"]).strip(),
            "field_type": str(field.get("field_type") or "").strip(),
            "is_primary_key": 0,
            "is_nullable": 1,
            "default_value": "",
            "description": str(field.get("description") or "").strip(),
            "is_related": 0,
            "remark": "",
        }
        for field in described["fields"]
        if not field.get("is_partition") and str(field["field_name"]).strip()
    ]
    if not fields:
        raise HTTPException(status_code=400, detail="DESCRIBE 未返回任何字段")

    ts = now_iso()
    with connect() as conn:
        try:
            cursor = conn.execute(
                "INSERT INTO data_dictionary_tables "
                "(database_name, table_name, category, table_owner, description, "
                "is_partition, partition_count, latest_partition, earliest_partition, "
                "default_data_source_id, is_deprecated, owner_id, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)",
                (
                    database_name,
                    table_name,
                    body.category.strip(),
                    str(described.get("owner") or "").strip(),
                    str(described.get("description") or "").strip(),
                    int(partition_info["isPartition"]),
                    partition_info["partitionCount"],
                    partition_info["latestPartition"],
                    partition_info["earliestPartition"],
                    body.data_source_id,
                    user["id"],
                    ts,
                    ts,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409, detail=f"库表 {database_name}.{table_name} 已存在于数据字典"
            )
        table_id = int(cursor.lastrowid)
        _replace_fields(conn, table_id, fields)
        for index, item in enumerate(partition_info["partitions"]):
            conn.execute(
                "INSERT INTO data_dictionary_partitions "
                "(table_id, partition_name, row_count, sort_order) VALUES (?, ?, ?, ?)",
                (table_id, item["name"], item["rowCount"], index),
            )
        result = _load_table(conn, table_id, user["id"])  # type: ignore[return-value]
    if partition_info.get("countError"):
        result["countError"] = partition_info["countError"]
    return result


@router.get("/data-dictionary/tables/{table_id}/comments")
def list_dictionary_comments(
    table_id: int,
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> list[dict[str, Any]]:
    """Table-level comments; shared by all users who can view the dictionary."""
    del user
    with connect() as conn:
        rows = conn.execute(
            COMMENT_SELECT + "WHERE c.table_id = ? ORDER BY c.created_at DESC, c.id DESC",
            (table_id,),
        ).fetchall()
        return [_comment_public(row) for row in rows]


@router.post("/data-dictionary/tables/{table_id}/comments", status_code=status.HTTP_201_CREATED)
def create_dictionary_comment(
    table_id: int,
    body: DictionaryCommentInput,
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> dict[str, Any]:
    with connect() as conn:
        exists = conn.execute(
            "SELECT 1 FROM data_dictionary_tables WHERE id = ?", (table_id,)
        ).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="数据字典表不存在")
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO data_dictionary_comments "
            "(table_id, user_id, category, content, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (table_id, user["id"], body.category, body.content.strip(), ts, ts),
        )
        row = conn.execute(
            COMMENT_SELECT + "WHERE c.id = ?", (cursor.lastrowid,)
        ).fetchone()
    return _comment_public(row)


@router.put("/data-dictionary/comments/{comment_id}")
def update_dictionary_comment(
    comment_id: int,
    body: DictionaryCommentInput,
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> dict[str, Any]:
    with connect() as conn:
        row = conn.execute(
            "SELECT user_id FROM data_dictionary_comments WHERE id = ?", (comment_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="评论不存在")
        if row["user_id"] != user["id"] and user.get("role_code") != "admin":
            raise HTTPException(status_code=403, detail="只能修改自己的评论")
        conn.execute(
            "UPDATE data_dictionary_comments SET category = ?, content = ?, updated_at = ? "
            "WHERE id = ?",
            (body.category, body.content.strip(), now_iso(), comment_id),
        )
        updated = conn.execute(COMMENT_SELECT + "WHERE c.id = ?", (comment_id,)).fetchone()
    return _comment_public(updated)


@router.delete("/data-dictionary/comments/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dictionary_comment(
    comment_id: int,
    user: dict[str, Any] = Depends(require("action:dataDictionary:view")),
) -> Response:
    with connect() as conn:
        row = conn.execute(
            "SELECT user_id FROM data_dictionary_comments WHERE id = ?", (comment_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="评论不存在")
        if row["user_id"] != user["id"] and user.get("role_code") != "admin":
            raise HTTPException(status_code=403, detail="只能删除自己的评论")
        conn.execute("DELETE FROM data_dictionary_comments WHERE id = ?", (comment_id,))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/data-dictionary/fields/{field_id}")
def patch_dictionary_field(
    field_id: int,
    body: DictionaryFieldPatch,
    user: dict[str, Any] = Depends(require("action:dataDictionary:edit")),
) -> dict[str, Any]:
    """Update a single field from the detail table's inline editor."""
    del user
    updates: dict[str, str] = {}
    if body.field_name is not None:
        name = body.field_name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="字段名不能为空")
        updates["field_name"] = name
    for key in ("field_type", "description", "remark"):
        value = getattr(body, key)
        if value is not None:
            updates[key] = value.strip()
    with connect() as conn:
        current = conn.execute(
            "SELECT * FROM data_dictionary_fields WHERE id = ?", (field_id,)
        ).fetchone()
        if current is None:
            raise HTTPException(status_code=404, detail="字段不存在")
        if "field_name" in updates:
            duplicate = conn.execute(
                "SELECT 1 FROM data_dictionary_fields "
                "WHERE table_id = ? AND LOWER(field_name) = LOWER(?) AND id != ?",
                (current["table_id"], updates["field_name"], field_id),
            ).fetchone()
            if duplicate is not None:
                raise HTTPException(
                    status_code=409, detail=f"字段名重复：{updates['field_name']}"
                )
        if updates:
            assignments = ", ".join(f"{key} = ?" for key in updates)
            conn.execute(
                f"UPDATE data_dictionary_fields SET {assignments} WHERE id = ?",
                (*updates.values(), field_id),
            )
            conn.execute(
                "UPDATE data_dictionary_tables SET updated_at = ? WHERE id = ?",
                (now_iso(), current["table_id"]),
            )
        updated = conn.execute(
            "SELECT * FROM data_dictionary_fields WHERE id = ?", (field_id,)
        ).fetchone()
    return _field_public(updated)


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
    with connect() as conn:
        result = _load_table(conn, table_id, user["id"])
    if result is None:
        raise HTTPException(status_code=404, detail="数据字典表不存在")
    return result


@router.patch("/data-dictionary/tables/{table_id}")
def patch_dictionary_table(
    table_id: int,
    body: DictionaryTablePatch,
    user: dict[str, Any] = Depends(require("action:dataDictionary:edit")),
) -> dict[str, Any]:
    """Update one visible column of a table from the list's inline editor."""
    updates: dict[str, Any] = {}
    if body.category is not None:
        updates["category"] = body.category.strip()
    if body.description is not None:
        updates["description"] = body.description.strip()
    if body.table_owner is not None:
        updates["table_owner"] = body.table_owner.strip()
    if body.is_deprecated is not None:
        updates["is_deprecated"] = int(body.is_deprecated)
    with connect() as conn:
        current = conn.execute(
            "SELECT id FROM data_dictionary_tables WHERE id = ?", (table_id,)
        ).fetchone()
        if current is None:
            raise HTTPException(status_code=404, detail="数据字典表不存在")
        if updates:
            assignments = ", ".join(f"{key} = ?" for key in updates)
            conn.execute(
                f"UPDATE data_dictionary_tables SET {assignments}, updated_at = ? WHERE id = ?",
                (*updates.values(), now_iso(), table_id),
            )
        result = _load_table(conn, table_id, user["id"])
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
                "is_partition, partition_count, latest_partition, earliest_partition, "
                "default_data_source_id, is_deprecated, owner_id, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    database_name,
                    table_name,
                    body.category.strip(),
                    body.table_owner.strip(),
                    body.description.strip(),
                    int(body.is_partition),
                    body.partition_count,
                    body.latest_partition.strip(),
                    body.earliest_partition.strip(),
                    body.default_data_source_id,
                    int(body.is_deprecated),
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
        _replace_partitions(conn, table_id, body.partitions)
        return _load_table(conn, table_id, user["id"])  # type: ignore[return-value]


@router.put("/data-dictionary/tables/{table_id}")
def update_dictionary_table(
    table_id: int,
    body: DictionaryTableInput,
    user: dict[str, Any] = Depends(require("action:dataDictionary:edit")),
) -> dict[str, Any]:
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
                "is_partition = ?, partition_count = ?, latest_partition = ?, "
                "earliest_partition = ?, default_data_source_id = ?, is_deprecated = ?, "
                "updated_at = ? WHERE id = ?",
                (
                    database_name,
                    table_name,
                    body.category.strip(),
                    body.table_owner.strip(),
                    body.description.strip(),
                    int(body.is_partition),
                    body.partition_count,
                    body.latest_partition.strip(),
                    body.earliest_partition.strip(),
                    body.default_data_source_id,
                    int(body.is_deprecated),
                    now_iso(),
                    table_id,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409, detail=f"库表 {database_name}.{table_name} 已存在"
            )
        _replace_fields(conn, table_id, fields)
        _replace_partitions(conn, table_id, body.partitions)
        return _load_table(conn, table_id, user["id"])  # type: ignore[return-value]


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
