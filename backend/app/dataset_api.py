"""REST API for Datasets.

A dataset is a reusable analysis table registered in three ways:

* ``upload``  – CSV / Excel text pasted from the browser is parsed locally,
  column types are inferred, and a CREATE TABLE + INSERT statement is generated
  and optionally executed against the selected Impala/Hive data source.
* ``table``   – an existing Impala/Hive table is registered by database + table
  name; its columns are discovered via DESCRIBE (with a manual fallback).
* ``feature`` – selected feature-store features are materialised into a wide
  table (one value column per feature) via CREATE TABLE AS SELECT.

Metadata lives in local SQLite; the actual warehouse DDL is delegated to the
shared :func:`execute_warehouse_write` helper used by the feature store.
"""

from __future__ import annotations

import base64
import binascii
import csv
import io
import json
import re
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from .api import has_permission, is_admin, load_visible_data_source, require
from .db import connect, now_iso
from .execution import impala_connect_params
from .schemas import (
    DatasetColumn,
    DatasetCreate,
    DatasetFeatureBuildRequest,
    DatasetUploadParseRequest,
)

router = APIRouter()

DATASET_SELECT = """
SELECT d.*, u.name AS owner_name,
       ds.name AS data_source_name, ds.type AS data_source_type
FROM datasets d
LEFT JOIN users u ON u.id = d.owner_id
LEFT JOIN data_sources ds ON ds.id = d.data_source_id
"""

_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_QUALIFIED_TABLE_RE = re.compile(
    r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$"
)
_DATA_TYPE_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_()]*$")
_MAX_RANGE_DAYS = 366


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _validate_identity(value: str, label: str) -> str:
    value = (value or "").strip()
    if not _IDENTIFIER_RE.fullmatch(value):
        raise HTTPException(status_code=400, detail=f"{label}不是合法的标识符：{value}")
    return value


def _qualified_table(database: str, table: str) -> str:
    parts = [(database or "").strip(), (table or "").strip()]
    if parts[0]:
        _validate_identity(parts[0], "数据库名")
    _validate_identity(parts[1], "表名")
    return ".".join(p for p in parts if p)


def _infer_type(values: list[str]) -> str:
    """Infer a Hive/Impala column type from a sample of string values."""
    sample = [v.strip() for v in values if v is not None and str(v).strip() != ""]
    if not sample:
        return "STRING"
    lowered = [v.lower() for v in sample]
    if all(v in ("true", "false", "yes", "no", "0", "1") for v in lowered):
        # Numeric 0/1 are more useful as INT; only treat pure true/false as BOOL.
        if all(v in ("true", "false", "yes", "no") for v in lowered):
            return "BOOLEAN"
    int_re = re.compile(r"^[+-]?\d+$")
    if all(int_re.match(v) for v in sample):
        return "BIGINT"
    float_re = re.compile(r"^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$")
    if all(float_re.match(v) for v in sample):
        return "DOUBLE"
    return "STRING"


def _sql_literal(value: str) -> str:
    return "'" + (value or "").replace("\\", "\\\\").replace("'", "''") + "'"


def _date_range(start: str, end: str) -> list[str]:
    """Inclusive YYYY-MM-DD date range; a single day when end is omitted."""
    start = (start or "").strip()
    end = (end or "").strip() or start
    if not start:
        raise HTTPException(status_code=400, detail="请指定开始日期")
    try:
        first = date.fromisoformat(start)
        last = date.fromisoformat(end)
    except ValueError:
        raise HTTPException(status_code=400, detail="日期格式应为 YYYY-MM-DD")
    if last < first:
        raise HTTPException(status_code=400, detail="结束日期不能早于开始日期")
    if (last - first).days + 1 > _MAX_RANGE_DAYS:
        raise HTTPException(status_code=400, detail=f"时间范围最多 {_MAX_RANGE_DAYS} 天")
    return [(first + timedelta(days=offset)).isoformat() for offset in range((last - first).days + 1)]


def _dataset_public(row: Any) -> dict[str, Any]:
    try:
        columns = json.loads(row["columns_json"] or "[]")
    except (ValueError, TypeError):
        columns = []
    try:
        feature_ids = json.loads(row["feature_ids"] or "[]")
    except (ValueError, TypeError):
        feature_ids = []
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "sourceType": row["source_type"],
        "dataSourceId": row["data_source_id"],
        "dataSourceName": row["data_source_name"] or "—",
        "dataSourceType": row["data_source_type"] or "",
        "databaseName": row["database_name"],
        "tableName": row["table_name"],
        "columns": columns,
        "rowCount": row["row_count"],
        "sqlText": row["sql_text"],
        "featureIds": feature_ids,
        "batchDate": row["batch_date"],
        "batchDateEnd": row["batch_date_end"] if "batch_date_end" in row.keys() else "",
        "fileName": row["file_name"],
        "status": row["status"],
        "error": row["error"],
        "isFavorite": bool(row["is_favorite"]),
        "ownerId": row["owner_id"],
        "ownerName": row["owner_name"] or "—",
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _load_dataset(conn, dataset_id: int, user: dict[str, Any]) -> Any:
    row = conn.execute(DATASET_SELECT + "WHERE d.id = ?", (dataset_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="数据集不存在")
    if not is_admin(user) and row["owner_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="无权访问该数据集")
    return row


def _execute_ddl(data_source_row: Any, statements: list[str]) -> dict[str, Any]:
    """Execute DDL/DML statements against Impala/Hive; mirror feature-store helper."""
    source_type = data_source_row["type"]
    if source_type not in ("impala", "hive"):
        return {
            "ok": False,
            "error": {"stage": "validate", "message": f"暂不支持 {source_type.upper()} 数据源；数据集仅支持 Impala / Hive"},
        }
    try:
        from impala.dbapi import connect as impala_connect
    except ImportError:
        return {
            "ok": False,
            "error": {"stage": "driver", "message": "未安装 impyla，请在后端虚拟环境执行 pip install impyla 后重试"},
        }

    connection = None
    cursor = None
    try:
        try:
            connection = impala_connect(**impala_connect_params(data_source_row))
            cursor = connection.cursor()
        except Exception as exc:
            return {"ok": False, "error": {"stage": "connect", "message": str(exc)}}
        for statement in statements:
            try:
                cursor.execute(statement)
            except Exception as exc:
                return {"ok": False, "error": {"stage": "execute", "message": str(exc)}}
        return {"ok": True, "error": None}
    finally:
        if cursor is not None:
            try:
                cursor.close()
            except Exception:
                pass
        if connection is not None:
            try:
                connection.close()
            except Exception:
                pass


def _describe_columns(data_source_row: Any, database: str, table: str) -> dict[str, Any]:
    """Discover columns via DESCRIBE; returns {ok, columns, error}."""
    source_type = data_source_row["type"]
    if source_type not in ("impala", "hive"):
        return {"ok": False, "error": f"暂不支持 {source_type.upper()} 数据源", "columns": []}
    try:
        from impala.dbapi import connect as impala_connect
    except ImportError:
        return {"ok": False, "error": "未安装 impyla", "columns": []}
    qualified = _qualified_table(database, table)
    connection = None
    cursor = None
    try:
        connection = impala_connect(**impala_connect_params(data_source_row))
        cursor = connection.cursor()
        cursor.execute(f"DESCRIBE {qualified}")
        rows = cursor.fetchall()
        columns: list[dict[str, str]] = []
        for row in rows:
            name = str(row[0]).strip()
            if not name or name.lower().startswith("#"):
                continue
            if name.lower() == "partitioned by":
                break
            columns.append({"name": name, "type": str(row[1]).strip() if len(row) > 1 else "STRING", "comment": ""})
        return {"ok": True, "columns": columns, "error": ""}
    except Exception as exc:
        return {"ok": False, "error": str(exc), "columns": []}
    finally:
        if cursor is not None:
            try:
                cursor.close()
            except Exception:
                pass
        if connection is not None:
            try:
                connection.close()
            except Exception:
                pass


# --------------------------------------------------------------------------- #
# List / detail / delete / favorite
# --------------------------------------------------------------------------- #
@router.get("/datasets")
def list_datasets(
    search: str = "",
    source_type: str = "all",
    favorite: bool = False,
    user: dict[str, Any] = Depends(require("menu:dataSources.datasets")),
) -> list[dict[str, Any]]:
    where: list[str] = []
    params: list[Any] = []
    if not is_admin(user):
        where.append("d.owner_id = ?")
        params.append(user["id"])
    if search.strip():
        term = f"%{search.strip().lower()}%"
        where.append("(LOWER(d.name) LIKE ? OR LOWER(d.description) LIKE ? OR LOWER(d.table_name) LIKE ?)")
        params.extend([term, term, term])
    if source_type in ("upload", "table", "feature"):
        where.append("d.source_type = ?")
        params.append(source_type)
    if favorite:
        where.append("d.is_favorite = 1")
    sql = DATASET_SELECT
    if where:
        sql += "WHERE " + " AND ".join(where)
    sql += " ORDER BY d.updated_at DESC, d.id DESC"
    with connect() as conn:
        rows = conn.execute(sql, params).fetchall()
        return [_dataset_public(row) for row in rows]


@router.get("/datasets/{dataset_id}")
def get_dataset(
    dataset_id: int,
    user: dict[str, Any] = Depends(require("menu:dataSources.datasets")),
) -> dict[str, Any]:
    with connect() as conn:
        return _dataset_public(_load_dataset(conn, dataset_id, user))


@router.delete("/datasets/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dataset(
    dataset_id: int,
    user: dict[str, Any] = Depends(require("menu:dataSources.datasets")),
) -> None:
    with connect() as conn:
        _load_dataset(conn, dataset_id, user)
        conn.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))


@router.post("/datasets/{dataset_id}/favorite")
def toggle_dataset_favorite(
    dataset_id: int,
    user: dict[str, Any] = Depends(require("menu:dataSources.datasets")),
) -> dict[str, Any]:
    with connect() as conn:
        row = _load_dataset(conn, dataset_id, user)
        new_value = 0 if row["is_favorite"] else 1
        conn.execute(
            "UPDATE datasets SET is_favorite = ?, updated_at = ? WHERE id = ?",
            (new_value, now_iso(), dataset_id),
        )
        return _dataset_public(_load_dataset(conn, dataset_id, user))


# --------------------------------------------------------------------------- #
# Way 1: parse pasted CSV / Excel text
# --------------------------------------------------------------------------- #
@router.post("/datasets/parse-upload")
def parse_upload(
    body: DatasetUploadParseRequest,
    user: dict[str, Any] = Depends(require("menu:dataSources.datasets")),
) -> dict[str, Any]:
    """Parse CSV / TSV text (as read by the browser) into headers, types and rows.

    The browser reads the local file as text; for .xlsx it converts the first
    sheet to TSV. This endpoint keeps the heavy parsing on the server while
    avoiding a binary upload endpoint.
    """
    del user
    content = body.content

    # Excel workbook arrives as base64; convert the first sheet to TSV text.
    if body.excel_base64:
        try:
            from openpyxl import load_workbook
        except ImportError:
            raise HTTPException(status_code=400, detail="未安装 openpyxl，无法解析 Excel 文件")
        try:
            raw = base64.b64decode(body.excel_base64, validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(status_code=400, detail="Excel 文件数据无效")
        if len(raw) > 30 * 1024 * 1024:
            raise HTTPException(status_code=400, detail="Excel 文件不能超过 30 MB")
        try:
            workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
            sheet = workbook.worksheets[0]
            lines: list[str] = []
            for row in sheet.iter_rows(values_only=True):
                cells = ["" if cell is None else str(cell) for cell in row]
                # Trim trailing empty cells but keep inner columns aligned.
                while cells and cells[-1] == "":
                    cells.pop()
                lines.append("\t".join(cells))
            workbook.close()
            content = "\n".join(lines)
            # Excel columns are separated by tabs regardless of sniffing.
            body.delimiter = body.delimiter or "\t"
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Excel 解析失败：{exc}")

    if not content.strip():
        raise HTTPException(status_code=400, detail="文件内容为空")

    delimiter = body.delimiter
    if not delimiter:
        first_line = content.splitlines()[0] if content.splitlines() else ""
        counts = {d: first_line.count(d) for d in (",", "\t", ";")}
        delimiter = max(counts, key=counts.get) if max(counts.values()) > 0 else ","
    if delimiter not in (",", "\t", ";"):
        raise HTTPException(status_code=400, detail="分隔符仅支持逗号、制表符或分号")

    try:
        reader = csv.reader(io.StringIO(content), delimiter=delimiter)
        all_rows = [row for row in reader if any(str(cell).strip() for cell in row)]
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"文件解析失败：{exc}")

    if not all_rows:
        raise HTTPException(status_code=400, detail="文件中没有可解析的数据")
    headers = [str(h).strip() or f"col_{i + 1}" for i, h in enumerate(all_rows[0])]
    seen: dict[str, int] = {}
    unique_headers: list[str] = []
    for header in headers:
        safe = re.sub(r"[^A-Za-z0-9_]", "_", header).strip("_") or "col"
        if not re.match(r"^[A-Za-z_]", safe):
            safe = "col_" + safe
        count = seen.get(safe, 0)
        seen[safe] = count + 1
        unique_headers.append(safe if count == 0 else f"{safe}_{count + 1}")

    data_rows = all_rows[1:]
    sample_rows = data_rows[: body.max_rows]
    columns: list[dict[str, str]] = []
    for idx, name in enumerate(unique_headers):
        values = [row[idx] if idx < len(row) else "" for row in sample_rows[:200]]
        columns.append({"name": name, "type": _infer_type(values), "comment": ""})

    return {
        "fileName": body.file_name,
        "delimiter": delimiter,
        "columns": columns,
        "rows": sample_rows,
        "rowCount": len(data_rows),
        "truncated": len(data_rows) > body.max_rows,
    }


# --------------------------------------------------------------------------- #
# Way 1 / 2 / 3: build SQL preview
# --------------------------------------------------------------------------- #
def _upload_statements(
    columns: list[dict[str, str]], rows_data: list[list[Any]], qualified: str
) -> list[str]:
    col_defs = ",\n  ".join(
        f"`{c['name']}` {c.get('type', 'STRING')}" for c in columns
    )
    create = f"CREATE TABLE IF NOT EXISTS {qualified} (\n  {col_defs}\n)"
    statements = [create]
    for row in rows_data:
        values = ", ".join(_sql_literal(str(cell)) for cell in row)
        statements.append(f"INSERT INTO TABLE {qualified} VALUES ({values})")
    return statements


@router.post("/datasets/preview-sql")
def preview_dataset_sql(
    body: DatasetCreate,
    user: dict[str, Any] = Depends(require("menu:dataSources.datasets")),
) -> dict[str, Any]:
    """Return the generated SQL for the chosen source without executing it."""
    del user
    qualified = _qualified_table(body.database_name, body.table_name)
    if body.source_type == "upload":
        rows = getattr(body, "rows", None) or []
        statements = _upload_statements(
            [c.model_dump() for c in body.columns], rows, qualified
        )
        return {"sql": ";\n".join(statements) + ";", "statements": statements}
    if body.source_type == "feature":
        return _feature_wide_sql(body, user, execute=False)
    # table source: registration only, no DDL
    return {"sql": f"-- 注册已有表：{qualified}", "statements": []}


@router.post("/datasets/preview-table")
def preview_table_columns(
    data_source_id: int,
    database_name: str = "",
    table_name: str = "",
    user: dict[str, Any] = Depends(require("menu:dataSources.datasets")),
) -> dict[str, Any]:
    """DESCRIBE an existing Impala/Hive table for the 'register table' flow."""
    with connect() as conn:
        data_source = load_visible_data_source(conn, user, data_source_id)
    return _describe_columns(data_source, database_name, table_name)


def _feature_wide_sql(
    body: DatasetCreate | DatasetFeatureBuildRequest,
    user: dict[str, Any],
    execute: bool,
) -> dict[str, Any]:
    """Build a partitioned wide table: one column per feature, one partition per day.

    The target table is created once with ``batchdate`` as its only partition
    column. Every day in the selected range is then written with an
    ``INSERT OVERWRITE ... PARTITION (batchdate='YYYY-MM-DD')``, so re-running a
    range is idempotent per partition instead of duplicating rows.
    """
    if not body.feature_ids:
        raise HTTPException(status_code=400, detail="请至少选择一个特征")
    qualified = _qualified_table(body.database_name, body.table_name)
    with connect() as conn:
        placeholders = ",".join("?" for _ in body.feature_ids)
        rows = conn.execute(
            "SELECT f.*, ds.id AS ds_id FROM feature_definitions f "
            "LEFT JOIN data_sources ds ON ds.id = f.data_source_id "
            f"WHERE f.id IN ({placeholders}) AND COALESCE(f.group_id, 0) > 0",
            tuple(body.feature_ids),
        ).fetchall()
        if not rows:
            raise HTTPException(status_code=404, detail="未找到选中的特征")
        if len(rows) != len(set(body.feature_ids)):
            raise HTTPException(
                status_code=400, detail="所选特征必须为特征组内的特征，独立特征已停用"
            )
        source_ids = {r["data_source_id"] for r in rows}
        target_tables = {(r["target_table"] or "").strip() for r in rows}
        if len(target_tables) != 1:
            raise HTTPException(status_code=400, detail="所选特征来自不同目标表，无法生成同一张宽表")
        start = (body.batch_date or "").strip()
        end = (getattr(body, "batch_date_end", "") or "").strip() or start
        dates = _date_range(start, end)
        grain = (getattr(body, "grain", "user") or "user").strip()
        if grain not in ("user", "loan"):
            raise HTTPException(status_code=400, detail="数据粒度仅支持用户或借据")
        key_cols = ["cust_no", "loan_no"] if grain == "loan" else ["cust_no"]
        label_table = rows[0]["target_table"]
        data_source_id = body.data_source_id or rows[0]["data_source_id"]
        try:
            data_source = load_visible_data_source(conn, user, data_source_id)
        except HTTPException:
            raise HTTPException(status_code=403, detail="无权访问特征所属数据源")

    if not _QUALIFIED_TABLE_RE.fullmatch(label_table or ""):
        raise HTTPException(status_code=400, detail=f"标签表名不合法：{label_table}")
    if len(source_ids) > 1:
        raise HTTPException(status_code=400, detail="所选特征来自不同数据源，请保持一致")

    # Column definitions double as dataset metadata shown in the detail dialog.
    columns: list[dict[str, str]] = [
        {"name": key, "type": "STRING", "comment": "数据粒度维度键"} for key in key_cols
    ]
    col_defs: list[str] = [f"`{key}` STRING" for key in key_cols]
    pivots: list[str] = []
    for r in rows:
        name = r["name"].replace("'", "''")
        col = r["value_column"]
        if not _IDENTIFIER_RE.fullmatch(col or ""):
            raise HTTPException(status_code=400, detail=f"特征值列不合法：{col}")
        data_type = (r["data_type"] or "STRING").strip().upper()
        if not _DATA_TYPE_RE.fullmatch(data_type):
            raise HTTPException(status_code=400, detail=f"特征数据类型不合法：{data_type}")
        columns.append({"name": col, "type": data_type, "comment": r["name"]})
        col_defs.append(f"`{col}` {data_type}")
        pivots.append(
            f"MAX(CASE WHEN feature_name = '{name}' THEN feature_value END) AS `{col}`"
        )
    columns.append({"name": "batchdate", "type": "STRING", "comment": "分区字段"})

    create = (
        f"CREATE TABLE IF NOT EXISTS {qualified} (\n  "
        + ",\n  ".join(col_defs)
        + "\n) PARTITIONED BY (batchdate STRING) STORED AS PARQUET"
    )
    select_keys = ",\n  ".join(f"`{key}`" for key in key_cols)
    pivot_sql = ",\n  ".join(pivots)
    where_keys = " AND ".join(f"`{key}` IS NOT NULL" for key in key_cols)
    statements = [create]
    for batch in dates:
        statements.append(
            f"INSERT OVERWRITE TABLE {qualified} PARTITION (batchdate='{batch}')\n"
            f"SELECT\n  {select_keys},\n  {pivot_sql}\n"
            f"FROM {label_table}\n"
            f"WHERE batchdate = '{batch}' AND {where_keys}\n"
            f"GROUP BY {', '.join(key_cols)}"
        )
    result = _execute_ddl(data_source, statements) if execute else {"ok": True, "error": None}
    return {
        "sql": ";\n".join(statements) + ";",
        "statements": statements,
        "executed": execute,
        "result": result,
        "featureCount": len(rows),
        "batchDate": dates[0],
        "batchDateEnd": dates[-1],
        "dates": dates,
        "columns": columns,
        "partitionColumn": "batchdate",
        "grain": grain,
    }


@router.post("/datasets/preview-feature")
def preview_feature_sql(
    body: DatasetFeatureBuildRequest,
    user: dict[str, Any] = Depends(require("menu:dataSources.datasets")),
) -> dict[str, Any]:
    return _feature_wide_sql(body, user, execute=False)


# --------------------------------------------------------------------------- #
# Create (persist + optional execution)
# --------------------------------------------------------------------------- #
@router.post("/datasets", status_code=status.HTTP_201_CREATED)
def create_dataset(
    body: DatasetCreate,
    user: dict[str, Any] = Depends(require("menu:dataSources.datasets")),
) -> dict[str, Any]:
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="数据集名称不能为空")
    if body.source_type not in ("upload", "table", "feature"):
        raise HTTPException(status_code=400, detail="未知的数据集来源类型")

    qualified = _qualified_table(body.database_name, body.table_name) if body.table_name else ""
    statements: list[str] = []
    exec_result: dict[str, Any] = {"ok": True, "error": None}
    status_value = "success"
    error_text = ""

    with connect() as conn:
        duplicate = conn.execute(
            "SELECT id FROM datasets WHERE owner_id = ? AND name = ?",
            (user["id"], name),
        ).fetchone()
        if duplicate:
            raise HTTPException(status_code=400, detail="同名数据集已存在")
        data_source = None
        if body.data_source_id:
            try:
                data_source = load_visible_data_source(conn, user, body.data_source_id)
            except HTTPException:
                raise HTTPException(status_code=403, detail="无权访问所选数据源")

    if body.source_type == "upload":
        rows_data = getattr(body, "rows", None) or []
        if not body.columns:
            raise HTTPException(status_code=400, detail="缺少列定义")
        statements = _upload_statements([c.model_dump() for c in body.columns], rows_data, qualified)
        if body.execute and data_source is not None:
            exec_result = _execute_ddl(data_source, statements)
        elif body.execute:
            exec_result = {"ok": False, "error": {"message": "请选择有效的数据源"}}
    elif body.source_type == "table":
        if not qualified:
            raise HTTPException(status_code=400, detail="请选择库名和表名")
        # Registration only; no DDL executed.
    else:  # feature
        wide = _feature_wide_sql(body, user, execute=bool(body.execute))
        statements = wide.get("statements", [])
        exec_result = wide.get("result", {"ok": True, "error": None})
        body.batch_date = wide.get("batchDate", body.batch_date)
        body.batch_date_end = wide.get("batchDateEnd", body.batch_date_end)
        # Wide-table columns are derived from the selected features so the
        # dataset detail view shows the real table shape including batchdate.
        if not body.columns:
            body.columns = [DatasetColumn(**c) for c in wide.get("columns", [])]

    if body.execute and not exec_result.get("ok"):
        status_value = "failed"
        error_text = (exec_result.get("error") or {}).get("message", "执行失败")

    sql_text = ";\n".join(statements) + ";" if statements else body.sql_text
    columns_json = json.dumps([c.model_dump() for c in body.columns], ensure_ascii=False)
    feature_ids_json = json.dumps(body.feature_ids)
    now = now_iso()
    with connect() as conn:
        cur = conn.execute(
            "INSERT INTO datasets (name, description, source_type, data_source_id, "
            "database_name, table_name, columns_json, row_count, sql_text, feature_ids, "
            "batch_date, batch_date_end, file_name, status, error, owner_id, created_at, updated_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                name, body.description.strip(), body.source_type, body.data_source_id,
                body.database_name.strip(), body.table_name.strip(), columns_json,
                body.row_count, sql_text, feature_ids_json, body.batch_date.strip(),
                body.batch_date_end.strip(), body.file_name.strip(), status_value,
                error_text, user["id"], now, now,
            ),
        )
        dataset_id = cur.lastrowid
        row = _load_dataset(conn, dataset_id, user)
    return _dataset_public(row)
