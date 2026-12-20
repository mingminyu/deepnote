"""REST API for the SQL-defined feature store.

Imported at the end of ``api.py`` so the shared auth / data-source helpers are
available without duplication. Feature definitions and categories live in the
local SQLite metadata store; the feature *values* are written back to the
warehouse long-format label table (cust_no, dt, feature_name, feature_value,
batchdate) by wrapping the user's SQL in an INSERT OVERWRITE ... SELECT.

Features can declare which dimensions form their grain (用户 / 用户+dt) and can
be scheduled for automatic builds. A background thread (feature_scheduler.py)
claims due features and calls :func:`run_feature_build` with trigger "schedule".
"""

from __future__ import annotations

import re
import sqlite3
import time
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response, status

from .api import has_permission, load_visible_data_source, require
from .db import connect, now_iso
from .execution import impala_connect_params
from .schemas import (
    FeatureBatchBuildRequest,
    FeatureBuildRequest,
    FeatureCategoryInput,
    FeatureCategoryUpdate,
    FeatureGroupBuildRequest,
    FeatureGroupPermissionsInput,
    FeatureGroupInput,
    FeatureGroupPreviewRequest,
    FeatureGroupScheduleRequest,
    FeatureSubcategoryInput,
    FeatureSubcategoryUpdate,
    FeatureInput,
    FeaturePatch,
    FeaturePreviewRequest,
    FeatureScheduleRequest,
)

router = APIRouter()

FEATURE_SELECT = """
SELECT f.*, u.name AS owner_name,
       ds.name AS data_source_name, ds.type AS data_source_type,
       fg.name AS group_name
FROM feature_definitions f
LEFT JOIN users u ON u.id = f.owner_id
LEFT JOIN data_sources ds ON ds.id = f.data_source_id
LEFT JOIN feature_groups fg ON fg.id = f.group_id
"""

_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_QUALIFIED_TABLE_RE = re.compile(
    r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$"
)

# Data grain of the label table. Two mutually exclusive options are exposed to
# users: 用户 (cust_no + batchdate) and 借据 (cust_no + loan_no + batchdate).
# batchdate is the static partition of the write-back, not a SELECT key column,
# so the persisted dimension keys are just cust_no (用户) or cust_no,loan_no (借据).
FEATURE_DIMENSIONS: list[dict[str, Any]] = [
    {"key": "cust_no", "label": "用户", "column": "cust_no", "required": True},
    {"key": "loan_no", "label": "借据号", "column": "loan_no", "required": False},
]
GRAIN_OPTIONS: list[dict[str, Any]] = [
    {"value": "user", "label": "用户", "dimensions": ["cust_no"], "columns": "cust_no + batchdate"},
    {"value": "loan", "label": "借据", "dimensions": ["cust_no", "loan_no"], "columns": "cust_no + loan_no + batchdate"},
]
_DIMENSION_KEYS = {item["key"] for item in FEATURE_DIMENSIONS}
_REQUIRED_DIMENSION = "cust_no"
DEFAULT_DIMENSIONS = ["cust_no"]


def dimension_columns(dimensions: list[str]) -> list[str]:
    """Normalize, validate and order a dimension key list for persistence.

    Valid grains are exactly ``cust_no`` (用户) or ``cust_no,loan_no`` (借据).
    Legacy databases may hold ``cust_no,dt``; ``dt`` is dropped so old data
    keeps working under the new 用户 grain without a rebuild.
    """
    if not dimensions:
        raise HTTPException(status_code=400, detail="至少选择一个维度")
    cleaned: list[str] = []
    for key in dimensions:
        key = str(key).strip()
        if key == "dt":
            continue  # legacy dimension, retired
        if key not in _DIMENSION_KEYS:
            raise HTTPException(status_code=400, detail=f"未知的维度：{key}")
        if key not in cleaned:
            cleaned.append(key)
    if _REQUIRED_DIMENSION not in cleaned:
        cleaned.insert(0, _REQUIRED_DIMENSION)
    return [item["key"] for item in FEATURE_DIMENSIONS if item["key"] in cleaned]


def grain_from_dimensions(raw: str | None) -> str:
    keys = [part.strip() for part in (raw or "").split(",") if part.strip()]
    return "loan" if "loan_no" in keys else "user"


def parse_dimensions(raw: str | None) -> list[str]:
    if not raw:
        return list(DEFAULT_DIMENSIONS)
    keys = [part.strip() for part in raw.split(",") if part.strip()]
    return dimension_columns(keys) if keys else list(DEFAULT_DIMENSIONS)


def compute_next_run(
    schedule_type: str,
    schedule_time: str,
    weekday: int,
    interval_minutes: int,
    base: datetime | None = None,
) -> str:
    """Return the next ISO timestamp for a schedule configuration."""
    base = base or datetime.now()
    if schedule_type == "interval":
        nxt = base + timedelta(minutes=max(1, interval_minutes))
    else:
        try:
            hh, mm = (int(part) for part in (schedule_time or "02:00").split(":")[:2])
        except (ValueError, TypeError):
            hh, mm = 2, 0
        hh, mm = max(0, min(23, hh)), max(0, min(59, mm))
        if schedule_type == "weekly":
            target = max(1, min(7, weekday)) - 1  # Python weekday: Mon=0
            days = (target - base.weekday()) % 7
            nxt = base + timedelta(days=days)
            nxt = nxt.replace(hour=hh, minute=mm, second=0, microsecond=0)
            if nxt <= base:
                nxt += timedelta(days=7)
        else:  # daily (also the safe default)
            nxt = base.replace(hour=hh, minute=mm, second=0, microsecond=0)
            if nxt <= base:
                nxt += timedelta(days=1)
    return nxt.isoformat(timespec="seconds")


def _feature_public(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "category": row["category"],
        "subcategory": row["subcategory"] if "subcategory" in row.keys() else "",
        "groupId": row["group_id"] if "group_id" in row.keys() else 0,
        "groupName": row["group_name"] if "group_name" in row.keys() else "",
        "dataSourceId": row["data_source_id"],
        "dataSourceName": row["data_source_name"] or "已删除的连接",
        "dataSourceType": row["data_source_type"] or "",
        "valueColumn": row["value_column"],
        "dataType": row["data_type"] if "data_type" in row.keys() else "STRING",
        "sqlText": row["sql_text"],
        "targetTable": row["target_table"],
        "batchDate": row["batch_date"],
        "dimensions": parse_dimensions(row["dimensions"] if "dimensions" in row.keys() else "cust_no"),
        "grain": grain_from_dimensions(row["dimensions"] if "dimensions" in row.keys() else ""),
        "description": row["description"],
        "ownerId": row["owner_id"],
        "ownerName": row["owner_name"] or "已注销用户",
        "isActive": bool(row["is_active"]),
        "scheduleEnabled": bool(row["schedule_enabled"]) if "schedule_enabled" in row.keys() else False,
        "scheduleType": row["schedule_type"] if "schedule_type" in row.keys() else "daily",
        "scheduleTime": row["schedule_time"] if "schedule_time" in row.keys() else "02:00",
        "scheduleWeekday": row["schedule_weekday"] if "schedule_weekday" in row.keys() else 1,
        "scheduleIntervalMinutes": row["schedule_interval_minutes"] if "schedule_interval_minutes" in row.keys() else 60,
        "nextRunAt": row["next_run_at"] if "next_run_at" in row.keys() else None,
        "lastRunAt": row["last_run_at"] if "last_run_at" in row.keys() else None,
        "lastBuildAt": row["last_build_at"],
        "lastBuildRows": row["last_build_rows"],
        "lastBuildStatus": row["last_build_status"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _load_feature(conn: sqlite3.Connection, feature_id: int) -> dict[str, Any] | None:
    row = conn.execute(FEATURE_SELECT + "WHERE f.id = ?", (feature_id,)).fetchone()
    return _feature_public(row) if row else None


def _validate_sql_identity(value: str, label: str) -> str:
    value = value.strip()
    if not _IDENTIFIER_RE.fullmatch(value):
        raise HTTPException(status_code=400, detail=f"{label}不是合法的列名：{value}")
    return value


def build_label_write_sql(
    name: str,
    value_column: str,
    target_table: str,
    batch_date: str,
    sql_text: str,
    dimensions: list[str] | None = None,
) -> str:
    """Wrap a feature SELECT into a warehouse label-table write-back statement.

    The label table is expected to be partitioned by ``(batchdate,
    feature_name)``; its logical columns are cust_no, dt, feature_name,
    feature_value, batchdate. Only the selected dimensions are emitted as key
    columns (cust_no is always present, dt is optional), which lets a feature
    be defined at 用户 or 用户+dt grain. Static partitions keep each build
    idempotent and stop features in the same batch from overwriting one another.
    """
    table = target_table.strip()
    if not _QUALIFIED_TABLE_RE.fullmatch(table):
        raise HTTPException(status_code=400, detail=f"目标标签表名不合法：{table}")
    column = _validate_sql_identity(value_column, "值列")
    core = sql_text.strip().rstrip(";").rstrip()
    if not core:
        raise HTTPException(status_code=400, detail="特征 SQL 不能为空")
    keys = dimension_columns(dimensions or ["cust_no"])
    safe_name = name.replace("'", "''")
    safe_batch = batch_date.replace("'", "''")
    key_lines = ",\n".join(
        f"       CAST({key} AS STRING) AS {key}" for key in keys
    )
    return (
        f"INSERT OVERWRITE TABLE {table} "
        f"PARTITION (batchdate='{safe_batch}', feature_name='{safe_name}')\n"
        f"SELECT {key_lines.lstrip()},\n"
        f"       CAST({column} AS STRING) AS feature_value\n"
        f"FROM (\n{core}\n) src"
    )


def execute_warehouse_write(
    ds_row: Any, statement: str, explain: bool = True, max_retries: int = 3
) -> dict[str, Any]:
    """Run a non-fetching SQL statement (INSERT OVERWRITE) against Impala/Hive."""
    source_type = ds_row["type"]
    if source_type not in ("impala", "hive"):
        return {
            "ok": False,
            "error": {"stage": "validate", "message": f"暂不支持 {source_type.upper()} 数据源；特征构建仅支持 Impala / Hive"},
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
    started = time.perf_counter()
    retries = 0
    try:
        try:
            connection = impala_connect(**impala_connect_params(ds_row))
            cursor = connection.cursor()
        except Exception as exc:
            return {"ok": False, "error": {"stage": "connect", "message": str(exc)}}

        if explain:
            while True:
                try:
                    cursor.execute("EXPLAIN " + statement)
                    break
                except Exception as exc:
                    retries += 1
                    if retries > max_retries:
                        return {"ok": False, "error": {"stage": "explain", "message": str(exc)}, "retries": retries}
                    time.sleep(0.4)

        exec_retries = 0
        while True:
            try:
                cursor.execute(statement)
                break
            except Exception as exc:
                exec_retries += 1
                if exec_retries > max_retries:
                    return {"ok": False, "error": {"stage": "execute", "message": str(exc)}, "retries": exec_retries}
                time.sleep(0.4)

        return {
            "ok": True,
            "explain_ok": explain,
            "retries": retries,
            "elapsed_ms": round((time.perf_counter() - started) * 1000, 1),
            "error": None,
        }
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


def run_feature_build(
    feature_id: int,
    batch_date: str,
    user: dict[str, Any],
    trigger: str = "manual",
) -> tuple[bool, dict[str, Any]]:
    """Shared build core used by the HTTP endpoint and the scheduler.

    Records one build-log row and refreshes the feature's last-build fields,
    regardless of success. Returns ``(success, payload)``; the payload carries
    ``error`` on failure and the generated SQL / timing on success.
    """
    with connect() as conn:
        row = conn.execute("SELECT * FROM feature_definitions WHERE id = ?", (feature_id,)).fetchone()
        if row is None:
            return False, {"error": {"message": "特征不存在"}, "status_code": 404}
        data_source = None
        try:
            data_source = load_visible_data_source(conn, user, row["data_source_id"])
        except HTTPException:
            pass

    resolved_batch = (batch_date or row["batch_date"] or "").strip()
    dimensions = parse_dimensions(row["dimensions"] if "dimensions" in row.keys() else "cust_no,dt")
    statement = ""
    result: dict[str, Any] = {"ok": False, "error": None, "elapsed_ms": 0}

    if data_source is None:
        result["error"] = {"stage": "validate", "message": "数据源不存在或无权访问"}
    elif not resolved_batch:
        result["error"] = {"stage": "validate", "message": "构建批次日期不能为空"}
    else:
        try:
            statement = build_label_write_sql(
                row["name"], row["value_column"], row["target_table"],
                resolved_batch, row["sql_text"], dimensions,
            )
        except HTTPException as exc:
            result["error"] = {"stage": "validate", "message": str(exc.detail)}
        else:
            result = execute_warehouse_write(data_source, statement, explain=True)

    error = result.get("error") or {}
    success = bool(result.get("ok"))
    status_value = "success" if success else "failed"
    # Always record the attempt (including validation/driver failures) so batch
    # runs and scheduled runs leave a traceable history row.
    with connect() as conn:
        conn.execute(
            "INSERT INTO feature_builds "
            "(feature_id, feature_name, batch_date, status, row_count, error, sql_text, "
            " elapsed_ms, built_by, build_trigger, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                feature_id, row["name"], resolved_batch, status_value, 0,
                error.get("message", "") if error else "", statement,
                result.get("elapsed_ms", 0), user["id"], trigger, now_iso(),
            ),
        )
        conn.execute(
            "UPDATE feature_definitions SET last_build_at = ?, last_build_rows = ?, "
            "last_build_status = ?, last_run_at = ?, updated_at = ? WHERE id = ?",
            (now_iso(), 0, status_value, now_iso(), now_iso(), feature_id),
        )
        refreshed = _load_feature(conn, feature_id)

    payload = {
        "feature": refreshed,
        "batchDate": resolved_batch,
        "sqlText": statement,
        "dimensions": dimensions,
        "trigger": trigger,
        "elapsedMs": result.get("elapsed_ms", 0),
        "explainOk": bool(result.get("explain_ok")),
        "error": error,
        "status_code": 400,
    }
    return success, payload


# --------------------------------------------------------------------------- #
# Dimensions catalog
# --------------------------------------------------------------------------- #
@router.get("/features/dimensions")
def list_feature_dimensions(
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> list[dict[str, Any]]:
    del user
    return FEATURE_DIMENSIONS


@router.get("/features/grains")
def list_feature_grains(
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> list[dict[str, Any]]:
    """Data-grain options for the write-back label table: 用户 / 借据."""
    del user
    return GRAIN_OPTIONS


# --------------------------------------------------------------------------- #
# Global build log (daily SQL runs + errors)
# --------------------------------------------------------------------------- #
@router.get("/features/build-logs")
def list_feature_build_logs(
    date: str = "",
    status: str = "",
    trigger: str = "",
    search: str = "",
    group_id: int = 0,
    limit: int = 500,
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> list[dict[str, Any]]:
    """Cross-feature build history with the executed SQL and error message.

    ``date`` matches the batch date (YYYY-MM-DD) unless a full created_at
    timestamp is supplied. Returns most-recent-first, capped by ``limit``.
    """
    del user
    clauses: list[str] = []
    params: list[Any] = []
    if date.strip():
        clauses.append("b.batch_date = ?")
        params.append(date.strip())
    if status.strip() in ("success", "failed"):
        clauses.append("b.status = ?")
        params.append(status.strip())
    if trigger.strip():
        clauses.append("b.build_trigger = ?")
        params.append(trigger.strip())
    if group_id > 0:
        clauses.append("f.group_id = ?")
        params.append(group_id)
    if search.strip():
        pattern = f"%{search.strip().lower()}%"
        clauses.append("(LOWER(b.feature_name) LIKE ? OR LOWER(b.sql_text) LIKE ? OR LOWER(b.error) LIKE ?)")
        params.extend([pattern, pattern, pattern])
    where = "WHERE " + " AND ".join(clauses) if clauses else ""
    with connect() as conn:
        rows = conn.execute(
            "SELECT b.*, u.name AS builder_name, fg.name AS group_name, f.data_type "
            "FROM feature_builds b "
            "LEFT JOIN users u ON u.id = b.built_by "
            "LEFT JOIN feature_definitions f ON f.id = b.feature_id "
            "LEFT JOIN feature_groups fg ON fg.id = f.group_id "
            + where +
            " ORDER BY b.created_at DESC, b.id DESC LIMIT ?",
            (*params, max(1, min(2000, limit))),
        ).fetchall()
        return [
            {
                "id": row["id"],
                "featureId": row["feature_id"],
                "featureName": row["feature_name"],
                "groupName": row["group_name"] if "group_name" in row.keys() else "",
                "batchDate": row["batch_date"],
                "status": row["status"],
                "rowCount": row["row_count"],
                "error": row["error"],
                "sqlText": row["sql_text"],
                "dataType": row["data_type"] if "data_type" in row.keys() else "STRING",
                "elapsedMs": row["elapsed_ms"],
                "builderName": row["builder_name"] or "已注销用户",
                "buildTrigger": row["build_trigger"] if "build_trigger" in row.keys() else "manual",
                "createdAt": row["created_at"],
            }
            for row in rows
        ]


# --------------------------------------------------------------------------- #
# Overview stats
# --------------------------------------------------------------------------- #
@router.get("/features/stats")
def feature_stats(
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> dict[str, Any]:
    del user
    with connect() as conn:
        total = conn.execute("SELECT COUNT(*) FROM feature_definitions").fetchone()[0]
        active = conn.execute("SELECT COUNT(*) FROM feature_definitions WHERE is_active = 1").fetchone()[0]
        scheduled = conn.execute(
            "SELECT COUNT(*) FROM feature_definitions WHERE schedule_enabled = 1"
        ).fetchone()[0]
        build_total = conn.execute("SELECT COUNT(*) FROM feature_builds").fetchone()[0]
        build_ok = conn.execute(
            "SELECT COUNT(*) FROM feature_builds WHERE status = 'success'"
        ).fetchone()[0]
    return {
        "total": total,
        "active": active,
        "inactive": total - active,
        "scheduled": scheduled,
        "buildTotal": build_total,
        "buildSuccess": build_ok,
        "successRate": round(build_ok / build_total * 100, 1) if build_total else 0.0,
    }


# --------------------------------------------------------------------------- #
# Categories
# --------------------------------------------------------------------------- #
@router.get("/features/categories")
def list_feature_categories(
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> list[dict[str, Any]]:
    del user
    with connect() as conn:
        return [
            {"id": row["id"], "name": row["name"], "sortOrder": row["sort_order"]}
            for row in conn.execute(
                "SELECT id, name, sort_order FROM feature_categories ORDER BY sort_order, id"
            ).fetchall()
        ]


@router.post("/features/categories", status_code=status.HTTP_201_CREATED)
def create_feature_category(
    body: FeatureCategoryInput,
    user: dict[str, Any] = Depends(require("action:features:create")),
) -> dict[str, Any]:
    del user
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="分类名称不能为空")
    with connect() as conn:
        try:
            cursor = conn.execute(
                "INSERT INTO feature_categories (name, sort_order, created_at) VALUES (?, ?, ?)",
                (name, body.sort_order, now_iso()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"分类「{name}」已存在")
        return {"id": int(cursor.lastrowid), "name": name, "sortOrder": body.sort_order}


@router.put("/features/categories/{category_id}")
def update_feature_category(
    category_id: int,
    body: FeatureCategoryUpdate,
    user: dict[str, Any] = Depends(require("action:features:edit")),
) -> dict[str, Any]:
    del user
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="分类名称不能为空")
    with connect() as conn:
        row = conn.execute(
            "SELECT name FROM feature_categories WHERE id = ?", (category_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="分类不存在")
        old = row["name"]
        try:
            conn.execute(
                "UPDATE feature_categories SET name = ?, sort_order = ? WHERE id = ?",
                (name, body.sort_order, category_id),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"分类「{name}」已存在")
        conn.execute(
            "UPDATE feature_definitions SET category = ?, updated_at = ? WHERE category = ?",
            (name, now_iso(), old),
        )
        # Keep the nested taxonomy in sync: subclasses point at categories by
        # name, so a category rename must move its subclasses to the new name.
        conn.execute(
            "UPDATE feature_subcategories SET category = ? WHERE category = ?",
            (name, old),
        )
        return {"id": category_id, "name": name, "sortOrder": body.sort_order}


@router.delete("/features/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_feature_category(
    category_id: int,
    user: dict[str, Any] = Depends(require("action:features:delete")),
) -> Response:
    del user
    with connect() as conn:
        row = conn.execute(
            "SELECT name FROM feature_categories WHERE id = ?", (category_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="分类不存在")
        conn.execute(
            "UPDATE feature_definitions SET category = '', subcategory = '', updated_at = ? WHERE category = ?",
            (now_iso(), row["name"]),
        )
        conn.execute("DELETE FROM feature_subcategories WHERE category = ?", (row["name"],))
        conn.execute("DELETE FROM feature_categories WHERE id = ?", (category_id,))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --------------------------------------------------------------------------- #
# Subcategories (second-level taxonomy under a category)
# --------------------------------------------------------------------------- #
@router.get("/features/subcategories")
def list_feature_subcategories(
    category: str = "",
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> list[dict[str, Any]]:
    del user
    with connect() as conn:
        if category.strip():
            rows = conn.execute(
                "SELECT id, category, name, sort_order FROM feature_subcategories "
                "WHERE category = ? ORDER BY sort_order, id",
                (category.strip(),),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, category, name, sort_order FROM feature_subcategories "
                "ORDER BY category, sort_order, id"
            ).fetchall()
        return [
            {"id": r["id"], "category": r["category"], "name": r["name"], "sortOrder": r["sort_order"]}
            for r in rows
        ]


@router.post("/features/subcategories", status_code=status.HTTP_201_CREATED)
def create_feature_subcategory(
    body: FeatureSubcategoryInput,
    user: dict[str, Any] = Depends(require("action:features:create")),
) -> dict[str, Any]:
    del user
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="子类名称不能为空")
    with connect() as conn:
        try:
            cursor = conn.execute(
                "INSERT INTO feature_subcategories (category, name, sort_order, created_at) "
                "VALUES (?, ?, ?, ?)",
                (body.category.strip(), name, body.sort_order, now_iso()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"该分类下子类「{name}」已存在")
        return {
            "id": int(cursor.lastrowid),
            "category": body.category.strip(),
            "name": name,
            "sortOrder": body.sort_order,
        }


@router.put("/features/subcategories/{subcategory_id}")
def update_feature_subcategory(
    subcategory_id: int,
    body: FeatureSubcategoryUpdate,
    user: dict[str, Any] = Depends(require("action:features:edit")),
) -> dict[str, Any]:
    del user
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="子类名称不能为空")
    with connect() as conn:
        row = conn.execute(
            "SELECT category, name FROM feature_subcategories WHERE id = ?", (subcategory_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="子类不存在")
        old_category, old_name = row["category"], row["name"]
        new_category = body.category.strip()
        try:
            conn.execute(
                "UPDATE feature_subcategories SET category = ?, name = ?, sort_order = ? WHERE id = ?",
                (new_category, name, body.sort_order, subcategory_id),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"该分类下子类「{name}」已存在")
        # Features reference the subclass by category+name; sync changed values.
        conn.execute(
            "UPDATE feature_definitions SET category = ?, subcategory = ?, updated_at = ? "
            "WHERE category = ? AND subcategory = ?",
            (new_category, name, now_iso(), old_category, old_name),
        )
        return {"id": subcategory_id, "category": new_category, "name": name, "sortOrder": body.sort_order}


@router.delete("/features/subcategories/{subcategory_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_feature_subcategory(
    subcategory_id: int,
    user: dict[str, Any] = Depends(require("action:features:delete")),
) -> Response:
    del user
    with connect() as conn:
        row = conn.execute(
            "SELECT category, name FROM feature_subcategories WHERE id = ?", (subcategory_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="子类不存在")
        conn.execute(
            "UPDATE feature_definitions SET subcategory = '', updated_at = ? "
            "WHERE category = ? AND subcategory = ?",
            (now_iso(), row["category"], row["name"]),
        )
        conn.execute("DELETE FROM feature_subcategories WHERE id = ?", (subcategory_id,))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --------------------------------------------------------------------------- #
# Preview / build SQL preview (static routes before /features/{id})
# --------------------------------------------------------------------------- #
@router.post("/features/preview")
def preview_feature_sql(
    body: FeaturePreviewRequest,
    user: dict[str, Any] = Depends(require("action:features:build")),
) -> dict[str, Any]:
    """EXPLAIN + limited SELECT to validate columns and show sample rows."""
    from .execution import execute_sql

    with connect() as conn:
        data_source = load_visible_data_source(conn, user, body.data_source_id)
    result = execute_sql(data_source, body.sql, explain=True, unlimited_rows=False)
    if not result.get("ok"):
        return {**result, "missingColumns": [], "valueColumnOk": False, "valid": False,
                "missingDimensions": []}

    columns = [str(col) for col in result.get("columns", [])]
    lowered = [col.lower() for col in columns]
    dims = dimension_columns(body.dimensions or ["cust_no"])
    dim_columns = [next(item["column"] for item in FEATURE_DIMENSIONS if item["key"] == key)
                   for key in dims]
    missing_dimensions = [col for col in dim_columns if col not in lowered]
    value_column = body.value_column.strip()
    value_ok = bool(value_column) and value_column.lower() in lowered
    return {
        **result,
        "columns": columns,
        "missingColumns": missing_dimensions,
        "missingDimensions": missing_dimensions,
        "dimensions": dims,
        "valueColumn": value_column,
        "valueColumnOk": value_ok,
        "valid": not missing_dimensions and value_ok,
    }


@router.post("/features/batch-build")
def batch_build_features(
    body: FeatureBatchBuildRequest,
    user: dict[str, Any] = Depends(require("action:features:build")),
) -> list[dict[str, Any]]:
    """Build several features in one request; each result is independent."""
    results: list[dict[str, Any]] = []
    for feature_id in body.ids:
        success, payload = run_feature_build(feature_id, body.batch_date, user, trigger="manual")
        feature = payload.get("feature") or {}
        results.append({
            "id": feature_id,
            "name": feature.get("name", ""),
            "ok": success,
            "message": "" if success else (payload.get("error") or {}).get("message", "构建失败"),
            "batchDate": payload.get("batchDate", ""),
        })
    return results


# --------------------------------------------------------------------------- #
# Feature groups (one SQL -> multiple feature variables)
# --------------------------------------------------------------------------- #
GROUP_SELECT = """
SELECT g.*, u.name AS owner_name,
       ds.name AS data_source_name, ds.type AS data_source_type
FROM feature_groups g
LEFT JOIN users u ON u.id = g.owner_id
LEFT JOIN data_sources ds ON ds.id = g.data_source_id
"""


def _group_public(row: Any, conn: sqlite3.Connection, user_id: int | None = None) -> dict[str, Any]:
    is_favorite = False
    if user_id is not None:
        is_favorite = conn.execute(
            "SELECT 1 FROM feature_group_favorites WHERE group_id = ? AND user_id = ?",
            (row["id"], user_id),
        ).fetchone() is not None
    variables = [
        _feature_public(v)
        for v in conn.execute(
            FEATURE_SELECT + "WHERE f.group_id = ? ORDER BY f.id", (row["id"],)
        ).fetchall()
    ]
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "category": row["category"] if "category" in row.keys() else "",
        "dataSourceId": row["data_source_id"],
        "dataSourceName": row["data_source_name"] or "已删除的连接",
        "dataSourceType": row["data_source_type"] or "",
        "sqlText": row["sql_text"],
        "dimensions": parse_dimensions(row["dimensions"] if "dimensions" in row.keys() else "cust_no"),
        "grain": grain_from_dimensions(row["dimensions"] if "dimensions" in row.keys() else ""),
        "targetTable": row["target_table"],
        "batchDate": row["batch_date"],
        "ownerId": row["owner_id"],
        "ownerName": row["owner_name"] or "已注销用户",
        "isActive": bool(row["is_active"]),
        "isFavorite": is_favorite,
        "scheduleEnabled": bool(row["schedule_enabled"]) if "schedule_enabled" in row.keys() else False,
        "scheduleType": row["schedule_type"] if "schedule_type" in row.keys() else "daily",
        "scheduleTime": row["schedule_time"] if "schedule_time" in row.keys() else "02:00",
        "scheduleWeekday": row["schedule_weekday"] if "schedule_weekday" in row.keys() else 1,
        "scheduleIntervalMinutes": row["schedule_interval_minutes"] if "schedule_interval_minutes" in row.keys() else 60,
        "nextRunAt": row["next_run_at"] if "next_run_at" in row.keys() else None,
        "lastRunAt": row["last_run_at"] if "last_run_at" in row.keys() else None,
        "lastBuildAt": row["last_build_at"],
        "lastBuildStatus": row["last_build_status"],
        "variableCount": len(variables),
        "variables": variables,
        "acl": _group_acl(conn, row["id"]),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _load_group(conn: sqlite3.Connection, group_id: int, user_id: int | None = None) -> dict[str, Any] | None:
    row = conn.execute(GROUP_SELECT + "WHERE g.id = ?", (group_id,)).fetchone()
    return _group_public(row, conn, user_id) if row else None


# --------------------------------------------------------------------------- #
# Feature-group level authorization (view / run / edit)
# --------------------------------------------------------------------------- #
_PERMISSION_RANK = {"view": 1, "run": 2, "edit": 3}


def _group_acl(conn: sqlite3.Connection, group_id: int) -> list[dict[str, Any]]:
    """Return the explicit authorization entries for a group."""
    return [
        {"userId": row["user_id"], "userName": row["name"] or row["username"],
         "permission": row["permission"]}
        for row in conn.execute(
            "SELECT p.user_id, p.permission, u.name, u.username "
            "FROM feature_group_permissions p LEFT JOIN users u ON u.id = p.user_id "
            "WHERE p.group_id = ? ORDER BY p.id",
            (group_id,),
        ).fetchall()
    ]


def _effective_permission(
    conn: sqlite3.Connection, group: Any, user: dict[str, Any]
) -> str:
    """Highest permission the user has on a group.

    Owner and users with the global feature-management action get 'edit'.
    Groups without any ACL rows inherit the global role ('edit') for backward
    compatibility, so existing deployments keep working unchanged.
    """
    if group["owner_id"] == user["id"]:
        return "edit"
    try:
        if has_permission(conn, user, "action:features:edit"):
            return "edit"
    except Exception:
        pass
    acl = conn.execute(
        "SELECT permission FROM feature_group_permissions WHERE group_id = ?",
        (group["id"],),
    ).fetchall()
    if not acl:
        return "edit"  # no explicit ACL -> inherit global role
    best = ""
    for row in conn.execute(
        "SELECT permission FROM feature_group_permissions WHERE group_id = ? AND user_id = ?",
        (group["id"], user["id"]),
    ).fetchall():
        perm = row["permission"]
        if _PERMISSION_RANK.get(perm, 0) > _PERMISSION_RANK.get(best, 0):
            best = perm
    return best


def _require_group_permission(
    conn: sqlite3.Connection, group_id: int, user: dict[str, Any], needed: str
) -> Any:
    row = conn.execute("SELECT * FROM feature_groups WHERE id = ?", (group_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="特征组不存在")
    effective = _effective_permission(conn, row, user)
    if _PERMISSION_RANK.get(effective, 0) < _PERMISSION_RANK.get(needed, 0):
        raise HTTPException(status_code=403, detail=f"需要特征组的{ {'view':'查看','run':'运行','edit':'编辑'}[needed] }权限")
    return row


def _validate_group_fields(
    name: str,
    sql_text: str,
    target_table: str,
    dims: list[str],
    variables: list[Any],
) -> tuple[str, str, str, list[str]]:
    """Field validation: required values + identifier/table format + uniqueness."""
    name = name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="特征组名称不能为空")
    if not sql_text.strip():
        raise HTTPException(status_code=400, detail="特征 SQL 不能为空")
    table = target_table.strip()
    if not table or not _QUALIFIED_TABLE_RE.fullmatch(table):
        raise HTTPException(status_code=400, detail=f"目标标签表名不合法：{table}")
    normalized_dims = dimension_columns(dims)
    if not variables:
        raise HTTPException(status_code=400, detail="特征组至少需要一个变量")
    seen_names: set[str] = set()
    seen_cols: set[str] = set()
    for var in variables:
        var_name = var.name.strip()
        if not var_name:
            raise HTTPException(status_code=400, detail="变量名称不能为空")
        if var_name in seen_names:
            raise HTTPException(status_code=400, detail=f"变量名称重复：{var_name}")
        seen_names.add(var_name)
        column = _validate_sql_identity(var.value_column, f"变量「{var_name}」的值列")
        if column in seen_cols:
            raise HTTPException(status_code=400, detail=f"变量值列重复：{column}")
        seen_cols.add(column)
    return name, sql_text.strip(), table, normalized_dims


def _group_shared_values(body: FeatureGroupInput) -> dict[str, Any]:
    enabled, s_type, s_time, s_weekday, s_interval, next_run = _schedule_values(body)  # type: ignore[arg-type]
    return {
        "data_source_id": body.data_source_id,
        "sql_text": body.sql_text.strip(),
        "dimensions": ",".join(dimension_columns(body.dimensions)),
        "target_table": body.target_table.strip(),
        "batch_date": body.batch_date.strip(),
        "schedule_enabled": enabled,
        "schedule_type": s_type,
        "schedule_time": s_time,
        "schedule_weekday": s_weekday,
        "schedule_interval_minutes": s_interval,
        "next_run_at": next_run,
    }


def _sync_group_variables(
    conn: sqlite3.Connection,
    group_id: int,
    variables: list[Any],
    shared: dict[str, Any],
    owner_id: int,
    ts: str,
) -> None:
    """Reconcile variable rows for a group, preserving ids so build history sticks."""
    incoming_ids: set[int] = set()
    for var in variables:
        var_name = var.name.strip()
        column = _validate_sql_identity(var.value_column, f"变量「{var_name}」的值列")
        var_id = getattr(var, "id", None)
        common = {
            "name": var_name,
            "category": var.category.strip(),
            "subcategory": var.subcategory.strip(),
            "value_column": column,
            "data_type": (getattr(var, "data_type", "") or "STRING").strip() or "STRING",
            "description": var.description.strip(),
            "is_active": int(var.is_active),
            **shared,
        }
        existing = None
        if var_id:
            existing = conn.execute(
                "SELECT id FROM feature_definitions WHERE id = ? AND group_id = ?", (var_id, group_id)
            ).fetchone()
        if existing is not None:
            incoming_ids.add(existing["id"])
            assignments = ", ".join(f"{key} = ?" for key in common)
            conn.execute(
                f"UPDATE feature_definitions SET {assignments}, updated_at = ? WHERE id = ?",
                (*common.values(), ts, existing["id"]),
            )
        else:
            cols = ("group_id", "owner_id", "created_at", "updated_at", *common.keys())
            vals = (group_id, owner_id, ts, ts, *common.values())
            try:
                new_cursor = conn.execute(
                    f"INSERT INTO feature_definitions ({', '.join(cols)}) "
                    f"VALUES ({', '.join('?' for _ in vals)})",
                    vals,
                )
                incoming_ids.add(int(new_cursor.lastrowid))
            except sqlite3.IntegrityError:
                raise HTTPException(status_code=409, detail=f"特征「{var_name}」已存在")
    # Variables removed from the group definition are deleted with the group.
    if incoming_ids:
        placeholders = ",".join("?" for _ in incoming_ids)
        conn.execute(
            f"DELETE FROM feature_definitions WHERE group_id = ? AND id NOT IN ({placeholders})",
            (group_id, *incoming_ids),
        )
    else:
        conn.execute("DELETE FROM feature_definitions WHERE group_id = ?", (group_id,))


def _validate_group_sql_columns(
    data_source: Any, sql_text: str, dims: list[str], value_columns: list[str]
) -> dict[str, Any]:
    """Run the shared SQL once (EXPLAIN + limited SELECT) to verify every declared column exists."""
    from .execution import execute_sql

    result = execute_sql(data_source, sql_text, explain=True, unlimited_rows=False)
    if not result.get("ok"):
        return {
            **result,
            "missingDimensions": [],
            "missingValueColumns": [],
            "valueColumnOk": False,
            "valid": False,
        }
    columns = [str(col) for col in result.get("columns", [])]
    lowered = [col.lower() for col in columns]
    dim_columns = [next(item["column"] for item in FEATURE_DIMENSIONS if item["key"] == key) for key in dims]
    missing_dims = [col for col in dim_columns if col not in lowered]
    missing_values = [col for col in value_columns if col.lower() not in lowered]
    return {
        **result,
        "columns": columns,
        "missingDimensions": missing_dims,
        "missingValueColumns": missing_values,
        "valueColumns": value_columns,
        "valueColumnOk": not missing_values,
        "valid": not missing_dims and not missing_values,
    }


@router.get("/features/groups")
def list_feature_groups(
    search: str = "",
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> list[dict[str, Any]]:
    with connect() as conn:
        if search.strip():
            pattern = f"%{search.strip().lower()}%"
            rows = conn.execute(
                GROUP_SELECT + "WHERE LOWER(g.name) LIKE ? OR LOWER(g.description) LIKE ? "
                "ORDER BY g.name, g.id",
                (pattern, pattern),
            ).fetchall()
        else:
            rows = conn.execute(GROUP_SELECT + "ORDER BY g.name, g.id").fetchall()
        result: list[dict[str, Any]] = []
        for row in rows:
            # Hide groups the user has no view permission on (owner/global role
            # always pass via _effective_permission).
            if _PERMISSION_RANK.get(_effective_permission(conn, row, user), 0) < 1:
                continue
            public = _group_public(row, conn, user["id"])
            public["myPermission"] = _effective_permission(conn, row, user)
            public["canRun"] = _PERMISSION_RANK.get(public["myPermission"], 0) >= 2
            public["canEdit"] = public["myPermission"] == "edit"
            result.append(public)
        return result


@router.post("/features/groups/preview")
def preview_feature_group(
    body: FeatureGroupPreviewRequest,
    user: dict[str, Any] = Depends(require("action:features:build")),
) -> dict[str, Any]:
    """EXPLAIN + limited SELECT; verify all variable value columns + dimensions exist."""
    with connect() as conn:
        data_source = load_visible_data_source(conn, user, body.data_source_id)
    result = _validate_group_sql_columns(data_source, body.sql, body.dimensions, body.value_columns)
    if not result.get("ok"):
        return result
    return result


@router.post("/features/groups", status_code=status.HTTP_201_CREATED)
def create_feature_group(
    body: FeatureGroupInput,
    user: dict[str, Any] = Depends(require("action:features:create")),
) -> dict[str, Any]:
    name, sql_text, table, dims = _validate_group_fields(
        body.name, body.sql_text, body.target_table, body.dimensions, body.variables
    )
    shared = _group_shared_values(body)
    with connect() as conn:
        if body.data_source_id:
            load_visible_data_source(conn, user, body.data_source_id)
        ts = now_iso()
        try:
            cursor = conn.execute(
                "INSERT INTO feature_groups "
                "(name, description, category, data_source_id, sql_text, dimensions, target_table, batch_date, "
                " schedule_enabled, schedule_type, schedule_time, schedule_weekday, "
                " schedule_interval_minutes, next_run_at, owner_id, is_active, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    name, body.description.strip(), body.category.strip(), shared["data_source_id"], shared["sql_text"],
                    shared["dimensions"], shared["target_table"], shared["batch_date"],
                    shared["schedule_enabled"], shared["schedule_type"], shared["schedule_time"],
                    shared["schedule_weekday"], shared["schedule_interval_minutes"], shared["next_run_at"],
                    user["id"], int(body.is_active), ts, ts,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"特征组「{name}」已存在")
        group_id = int(cursor.lastrowid)
        _sync_group_variables(conn, group_id, body.variables, shared, user["id"], ts)
        result = _load_group(conn, group_id)
    return result  # type: ignore[return-value]


@router.get("/features/groups/{group_id}")
def get_feature_group(
    group_id: int,
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> dict[str, Any]:
    with connect() as conn:
        result = _load_group(conn, group_id, user["id"])
    if result is None:
        raise HTTPException(status_code=404, detail="特征组不存在")
    return result


@router.put("/features/groups/{group_id}")
def update_feature_group(
    group_id: int,
    body: FeatureGroupInput,
    user: dict[str, Any] = Depends(require("action:features:edit")),
) -> dict[str, Any]:
    name, sql_text, table, dims = _validate_group_fields(
        body.name, body.sql_text, body.target_table, body.dimensions, body.variables
    )
    shared = _group_shared_values(body)
    with connect() as conn:
        _require_group_permission(conn, group_id, user, "edit")
        if body.data_source_id:
            load_visible_data_source(conn, user, body.data_source_id)
        ts = now_iso()
        try:
            conn.execute(
                "UPDATE feature_groups SET name = ?, description = ?, category = ?, data_source_id = ?, sql_text = ?, "
                "dimensions = ?, target_table = ?, batch_date = ?, schedule_enabled = ?, schedule_type = ?, "
                "schedule_time = ?, schedule_weekday = ?, schedule_interval_minutes = ?, next_run_at = ?, "
                "is_active = ?, updated_at = ? WHERE id = ?",
                (
                    name, body.description.strip(), body.category.strip(), shared["data_source_id"], shared["sql_text"],
                    shared["dimensions"], shared["target_table"], shared["batch_date"],
                    shared["schedule_enabled"], shared["schedule_type"], shared["schedule_time"],
                    shared["schedule_weekday"], shared["schedule_interval_minutes"], shared["next_run_at"],
                    int(body.is_active), ts, group_id,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"特征组「{name}」已存在")
        _sync_group_variables(conn, group_id, body.variables, shared, user["id"], ts)
        result = _load_group(conn, group_id)
    return result  # type: ignore[return-value]


@router.post("/features/groups/{group_id}/schedule")
def update_feature_group_schedule(
    group_id: int,
    body: FeatureGroupScheduleRequest,
    user: dict[str, Any] = Depends(require("action:features:build")),
) -> dict[str, Any]:
    """Enable/disable or tune a group's schedule; mirror to its variable rows."""
    del user
    with connect() as conn:
        row = conn.execute("SELECT * FROM feature_groups WHERE id = ?", (group_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="特征组不存在")
        enabled = row["schedule_enabled"] if body.enabled is None else int(body.enabled)
        s_type = body.schedule_type or row["schedule_type"]
        if s_type not in ("daily", "weekly", "interval"):
            raise HTTPException(status_code=400, detail="调度类型无效")
        s_time = body.schedule_time or row["schedule_time"]
        s_weekday = body.schedule_weekday if body.schedule_weekday is not None else row["schedule_weekday"]
        s_interval = body.schedule_interval_minutes if body.schedule_interval_minutes is not None else row["schedule_interval_minutes"]
        next_run = compute_next_run(s_type, s_time, s_weekday, s_interval) if enabled else None
        fields = {
            "schedule_enabled": enabled, "schedule_type": s_type, "schedule_time": s_time,
            "schedule_weekday": s_weekday, "schedule_interval_minutes": s_interval, "next_run_at": next_run,
        }
        assignments = ", ".join(f"{key} = ?" for key in fields)
        conn.execute(
            f"UPDATE feature_groups SET {assignments}, updated_at = ? WHERE id = ?",
            (*fields.values(), now_iso(), group_id),
        )
        conn.execute(
            f"UPDATE feature_definitions SET {assignments}, updated_at = ? WHERE group_id = ?",
            (*fields.values(), now_iso(), group_id),
        )
        result = _load_group(conn, group_id, user["id"])
    return result  # type: ignore[return-value]


@router.post("/features/groups/{group_id}/favorite")
def toggle_feature_group_favorite(
    group_id: int,
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> dict[str, Any]:
    """Toggle the current user's favorite flag on a feature group."""
    with connect() as conn:
        exists = conn.execute(
            "SELECT 1 FROM feature_groups WHERE id = ?", (group_id,)
        ).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="特征组不存在")
        current = conn.execute(
            "SELECT id FROM feature_group_favorites WHERE group_id = ? AND user_id = ?",
            (group_id, user["id"]),
        ).fetchone()
        if current is None:
            conn.execute(
                "INSERT INTO feature_group_favorites (group_id, user_id, created_at) "
                "VALUES (?, ?, ?)",
                (group_id, user["id"], now_iso()),
            )
            return {"isFavorite": True}
        conn.execute(
            "DELETE FROM feature_group_favorites WHERE id = ?", (current["id"],)
        )
        return {"isFavorite": False}


@router.post("/features/groups/{group_id}/active")
def toggle_feature_group_active(
    group_id: int,
    user: dict[str, Any] = Depends(require("action:features:edit")),
) -> dict[str, Any]:
    """Enable/disable a feature group and mirror the flag to its variable rows."""
    del user
    with connect() as conn:
        row = conn.execute(
            "SELECT is_active FROM feature_groups WHERE id = ?", (group_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="特征组不存在")
        active = 0 if row["is_active"] else 1
        ts = now_iso()
        conn.execute(
            "UPDATE feature_groups SET is_active = ?, updated_at = ? WHERE id = ?",
            (active, ts, group_id),
        )
        conn.execute(
            "UPDATE feature_definitions SET is_active = ?, updated_at = ? WHERE group_id = ?",
            (active, ts, group_id),
        )
        result = _load_group(conn, group_id)
    return result  # type: ignore[return-value]


@router.get("/features/groups/{group_id}/permissions")
def get_feature_group_permissions(
    group_id: int,
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> dict[str, Any]:
    """List users authorized on a group plus all users available to grant."""
    with connect() as conn:
        group = conn.execute(
            "SELECT id, owner_id FROM feature_groups WHERE id = ?", (group_id,)
        ).fetchone()
        if group is None:
            raise HTTPException(status_code=404, detail="特征组不存在")
        acl = _group_acl(conn, group_id)
        users = [
            {"id": row["id"], "name": row["name"], "username": row["username"]}
            for row in conn.execute(
                "SELECT id, name, username FROM users WHERE is_active = 1 ORDER BY name, username"
            ).fetchall()
        ]
        return {"acl": acl, "ownerId": group["owner_id"], "users": users}


@router.put("/features/groups/{group_id}/permissions")
def set_feature_group_permissions(
    group_id: int,
    body: FeatureGroupPermissionsInput,
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> dict[str, Any]:
    """Replace the authorization list. Only the owner / global editor may do this."""
    with connect() as conn:
        group = conn.execute(
            "SELECT id, owner_id FROM feature_groups WHERE id = ?", (group_id,)
        ).fetchone()
        if group is None:
            raise HTTPException(status_code=404, detail="特征组不存在")
        if group["owner_id"] != user["id"] and not has_permission(conn, user, "action:features:edit"):
            raise HTTPException(status_code=403, detail="仅特征组所有者或管理员可管理授权")
        clean: list[tuple[int, str]] = []
        for item in body.items:
            if item.permission not in _PERMISSION_RANK:
                raise HTTPException(status_code=400, detail=f"非法权限：{item.permission}")
            if item.user_id == group["owner_id"]:
                continue  # owner keeps full access implicitly
            clean.append((item.user_id, item.permission))
        seen: set[int] = set()
        deduped: list[tuple[int, str]] = []
        for uid, perm in clean:
            if uid in seen:
                continue
            seen.add(uid)
            deduped.append((uid, perm))
        conn.execute("DELETE FROM feature_group_permissions WHERE group_id = ?", (group_id,))
        for uid, perm in deduped:
            conn.execute(
                "INSERT INTO feature_group_permissions "
                "(group_id, user_id, permission, created_at) VALUES (?, ?, ?, ?)",
                (group_id, uid, perm, now_iso()),
            )
        conn.execute(
            "UPDATE feature_groups SET updated_at = ? WHERE id = ?", (now_iso(), group_id)
        )
        return {"acl": _group_acl(conn, group_id)}


@router.get("/features/groups/{group_id}/batches")
def list_feature_group_batches(
    group_id: int,
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> list[dict[str, Any]]:
    """Historical batch dates a group has already built (for backfill picker)."""
    del user
    with connect() as conn:
        group = conn.execute("SELECT id FROM feature_groups WHERE id = ?", (group_id,)).fetchone()
        if group is None:
            raise HTTPException(status_code=404, detail="特征组不存在")
        rows = conn.execute(
            "SELECT b.batch_date, b.status, COUNT(*) AS cnt, MAX(b.created_at) AS last_at "
            "FROM feature_builds b "
            "JOIN feature_definitions f ON f.id = b.feature_id "
            "WHERE f.group_id = ? AND b.batch_date <> '' "
            "GROUP BY b.batch_date ORDER BY b.batch_date DESC",
            (group_id,),
        ).fetchall()
        return [
            {
                "batchDate": row["batch_date"],
                "status": "failed" if any(
                    r["batch_date"] == row["batch_date"] and r["status"] == "failed"
                    for r in rows
                ) else "success",
                "buildCount": row["cnt"],
                "lastAt": row["last_at"],
            }
            for row in rows
        ]


@router.post("/features/groups/{group_id}/build")
def build_feature_group(
    group_id: int,
    body: FeatureGroupBuildRequest,
    user: dict[str, Any] = Depends(require("action:features:build")),
) -> dict[str, Any]:
    """Validate the shared SQL once, then write each selected variable to its partition.

    A batch date range (batch_date .. batch_date_end, inclusive) runs every day
    in the range; each day re-validates nothing and runs all selected variables,
    so results are grouped per date.
    """
    with connect() as conn:
        group_row = _require_group_permission(conn, group_id, user, "run")
        variables = conn.execute(
            "SELECT * FROM feature_definitions WHERE group_id = ? ORDER BY id", (group_id,)
        ).fetchall()
    if not variables:
        raise HTTPException(status_code=400, detail="特征组没有可构建的变量")
    selected = [v for v in variables if not body.variable_ids or v["id"] in body.variable_ids]
    if not selected:
        raise HTTPException(status_code=400, detail="未选中任何变量")

    start = (body.batch_date or group_row["batch_date"] or "").strip()
    if not start:
        raise HTTPException(status_code=400, detail="构建批次日期不能为空")
    end = (body.batch_date_end or "").strip() or start

    # Build the inclusive list of dates; guard against absurd ranges.
    dates: list[str] = []
    try:
        cur = datetime.strptime(start, "%Y-%m-%d")
        last = datetime.strptime(end, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="日期格式应为 YYYY-MM-DD")
    if last < cur:
        raise HTTPException(status_code=400, detail="结束日期不能早于开始日期")
    while cur <= last:
        dates.append(cur.strftime("%Y-%m-%d"))
        cur += timedelta(days=1)
        if len(dates) > 366:
            raise HTTPException(status_code=400, detail="回刷日期范围不能超过一年")

    with connect() as conn:
        data_source = load_visible_data_source(conn, user, group_row["data_source_id"])

    # Pre-build validation: run the shared SQL once, ensure every declared value column exists.
    dims = parse_dimensions(group_row["dimensions"] if "dimensions" in group_row.keys() else "cust_no,dt")
    validation = _validate_group_sql_columns(
        data_source, group_row["sql_text"], dims, [v["value_column"] for v in selected]
    )
    if not validation.get("valid"):
        message = (validation.get("error") or {}).get("message") or ""
        if validation.get("missingDimensions") or validation.get("missingValueColumns"):
            parts: list[str] = []
            if validation.get("missingDimensions"):
                parts.append("缺少维度列：" + "、".join(validation["missingDimensions"]))
            if validation.get("missingValueColumns"):
                parts.append("缺少值列：" + "、".join(validation["missingValueColumns"]))
            message = "；".join(parts)
        raise HTTPException(status_code=400, detail=message or "SQL 字段校验未通过，构建已取消")

    trigger = body.trigger if body.trigger in ("manual", "backfill") else "manual"
    results: list[dict[str, Any]] = []
    per_date: list[dict[str, Any]] = []
    for batch in dates:
        day_ok = 0
        for var in selected:
            success, payload = run_feature_build(var["id"], batch, user, trigger=trigger)
            feature = payload.get("feature") or {}
            results.append({
                "id": var["id"],
                "name": feature.get("name", var["name"]),
                "batchDate": batch,
                "ok": success,
                "message": "" if success else (payload.get("error") or {}).get("message", "构建失败"),
            })
            if success:
                day_ok += 1
        per_date.append({"batchDate": batch, "successCount": day_ok, "totalCount": len(selected)})

    ok_count = sum(1 for item in results if item["ok"])
    with connect() as conn:
        conn.execute(
            "UPDATE feature_groups SET last_build_at = ?, last_build_status = ?, "
            "last_run_at = ?, updated_at = ? WHERE id = ?",
            (now_iso(), "success" if ok_count == len(results) else "partial", now_iso(), now_iso(), group_id),
        )
        result = _load_group(conn, group_id)
    return {
        "group": result,
        "batchDate": start,
        "batchDateEnd": end,
        "dates": dates,
        "perDate": per_date,
        "validation": {
            "columns": validation.get("columns", []),
            "explainOk": bool(validation.get("explain_ok")),
        },
        "results": results,
        "successCount": ok_count,
        "totalCount": len(results),
    }


@router.delete("/features/groups/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_feature_group(
    group_id: int,
    user: dict[str, Any] = Depends(require("action:features:delete")),
) -> Response:
    with connect() as conn:
        _require_group_permission(conn, group_id, user, "edit")
        conn.execute("DELETE FROM feature_definitions WHERE group_id = ?", (group_id,))
        cursor = conn.execute("DELETE FROM feature_groups WHERE id = ?", (group_id,))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="特征组不存在")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --------------------------------------------------------------------------- #
# Feature definitions
# --------------------------------------------------------------------------- #
@router.get("/features")
def list_features(
    search: str = "",
    category: str = "",
    subcategory: str = "",
    active: str = "",
    scheduled: str = "",
    dimension: str = "",
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> list[dict[str, Any]]:
    del user
    clauses: list[str] = []
    params: list[Any] = []
    if search.strip():
        pattern = f"%{search.strip().lower()}%"
        clauses.append(
            "(LOWER(f.name) LIKE ? OR LOWER(f.description) LIKE ? OR LOWER(f.sql_text) LIKE ?)"
        )
        params.extend([pattern, pattern, pattern])
    if category.strip():
        clauses.append("f.category = ?")
        params.append(category.strip())
    if subcategory.strip():
        clauses.append("f.subcategory = ?")
        params.append(subcategory.strip())
    if active in ("true", "false"):
        clauses.append("f.is_active = ?")
        params.append(1 if active == "true" else 0)
    if scheduled in ("true", "false"):
        clauses.append("f.schedule_enabled = ?")
        params.append(1 if scheduled == "true" else 0)
    if dimension.strip():
        clauses.append("f.dimensions LIKE ?")
        params.append(f"%{dimension.strip()}%")
    where = "WHERE " + " AND ".join(clauses) if clauses else ""
    with connect() as conn:
        rows = conn.execute(
            FEATURE_SELECT + where + " ORDER BY f.category, f.name, f.id", params
        ).fetchall()
        return [_feature_public(row) for row in rows]


@router.get("/features/{feature_id}")
def get_feature(
    feature_id: int,
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> dict[str, Any]:
    del user
    with connect() as conn:
        result = _load_feature(conn, feature_id)
    if result is None:
        raise HTTPException(status_code=404, detail="特征不存在")
    return result


def _schedule_values(body: FeatureInput) -> tuple[int, str, str, int, int, str | None]:
    schedule_type = body.schedule_type if body.schedule_type in ("daily", "weekly", "interval") else "daily"
    schedule_time = body.schedule_time or "02:00"
    weekday = body.schedule_weekday
    interval = body.schedule_interval_minutes
    next_run = compute_next_run(schedule_type, schedule_time, weekday, interval) if body.schedule_enabled else None
    return int(body.schedule_enabled), schedule_type, schedule_time, weekday, interval, next_run


@router.post("/features", status_code=status.HTTP_201_CREATED)
def create_feature(
    body: FeatureInput,
    user: dict[str, Any] = Depends(require("action:features:create")),
) -> dict[str, Any]:
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="特征名称不能为空")
    value_column = _validate_sql_identity(body.value_column, "值列")
    if not body.sql_text.strip():
        raise HTTPException(status_code=400, detail="特征 SQL 不能为空")
    dims = dimension_columns(body.dimensions)
    enabled, s_type, s_time, s_weekday, s_interval, next_run = _schedule_values(body)
    with connect() as conn:
        load_visible_data_source(conn, user, body.data_source_id) if body.data_source_id else None
        ts = now_iso()
        try:
            cursor = conn.execute(
                "INSERT INTO feature_definitions "
                "(name, category, subcategory, data_source_id, value_column, data_type, sql_text, target_table, "
                " batch_date, dimensions, schedule_enabled, schedule_type, schedule_time, "
                " schedule_weekday, schedule_interval_minutes, next_run_at, "
                " description, owner_id, is_active, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    name, body.category.strip(), body.subcategory.strip(),
                    body.data_source_id, value_column, body.data_type.strip() or "STRING",
                    body.sql_text.strip(), body.target_table.strip(), body.batch_date.strip(),
                    ",".join(dims), enabled, s_type, s_time, s_weekday, s_interval, next_run,
                    body.description.strip(), user["id"], int(body.is_active), ts, ts,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"特征「{name}」已存在")
        result = _load_feature(conn, int(cursor.lastrowid))
    return result  # type: ignore[return-value]


@router.put("/features/{feature_id}")
def update_feature(
    feature_id: int,
    body: FeatureInput,
    user: dict[str, Any] = Depends(require("action:features:edit")),
) -> dict[str, Any]:
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="特征名称不能为空")
    value_column = _validate_sql_identity(body.value_column, "值列")
    if not body.sql_text.strip():
        raise HTTPException(status_code=400, detail="特征 SQL 不能为空")
    dims = dimension_columns(body.dimensions)
    enabled, s_type, s_time, s_weekday, s_interval, next_run = _schedule_values(body)
    with connect() as conn:
        current = conn.execute(
            "SELECT id FROM feature_definitions WHERE id = ?", (feature_id,)
        ).fetchone()
        if current is None:
            raise HTTPException(status_code=404, detail="特征不存在")
        if body.data_source_id:
            load_visible_data_source(conn, user, body.data_source_id)
        try:
            conn.execute(
                "UPDATE feature_definitions SET name = ?, category = ?, subcategory = ?, data_source_id = ?, "
                "value_column = ?, data_type = ?, sql_text = ?, target_table = ?, batch_date = ?, dimensions = ?, "
                "schedule_enabled = ?, schedule_type = ?, schedule_time = ?, schedule_weekday = ?, "
                "schedule_interval_minutes = ?, next_run_at = ?, description = ?, is_active = ?, "
                "updated_at = ? WHERE id = ?",
                (
                    name, body.category.strip(), body.subcategory.strip(),
                    body.data_source_id, value_column, body.data_type.strip() or "STRING",
                    body.sql_text.strip(), body.target_table.strip(), body.batch_date.strip(),
                    ",".join(dims), enabled, s_type, s_time, s_weekday, s_interval, next_run,
                    body.description.strip(), int(body.is_active), now_iso(), feature_id,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"特征「{name}」已存在")
        result = _load_feature(conn, feature_id)
    return result  # type: ignore[return-value]


@router.patch("/features/{feature_id}")
def patch_feature(
    feature_id: int,
    body: FeaturePatch,
    user: dict[str, Any] = Depends(require("action:features:edit")),
) -> dict[str, Any]:
    del user
    updates: dict[str, Any] = {}
    if body.category is not None:
        updates["category"] = body.category.strip()
    if body.subcategory is not None:
        updates["subcategory"] = body.subcategory.strip()
    if body.description is not None:
        updates["description"] = body.description.strip()
    if body.is_active is not None:
        updates["is_active"] = int(body.is_active)
    if body.batch_date is not None:
        updates["batch_date"] = body.batch_date.strip()
    if body.schedule_enabled is not None:
        updates["schedule_enabled"] = int(body.schedule_enabled)
    with connect() as conn:
        row = conn.execute(
            "SELECT schedule_type, schedule_time, schedule_weekday, schedule_interval_minutes, "
            "schedule_enabled FROM feature_definitions WHERE id = ?", (feature_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="特征不存在")
        if "schedule_enabled" in updates:
            enabled = updates["schedule_enabled"]
            updates["next_run_at"] = (
                compute_next_run(row["schedule_type"], row["schedule_time"],
                                 row["schedule_weekday"], row["schedule_interval_minutes"])
                if enabled else None
            )
        if updates:
            assignments = ", ".join(f"{key} = ?" for key in updates)
            conn.execute(
                f"UPDATE feature_definitions SET {assignments}, updated_at = ? WHERE id = ?",
                (*updates.values(), now_iso(), feature_id),
            )
        result = _load_feature(conn, feature_id)
    return result  # type: ignore[return-value]


@router.post("/features/{feature_id}/schedule")
def update_feature_schedule(
    feature_id: int,
    body: FeatureScheduleRequest,
    user: dict[str, Any] = Depends(require("action:features:build")),
) -> dict[str, Any]:
    """Enable/disable or tune a feature's schedule without touching its SQL."""
    del user
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM feature_definitions WHERE id = ?", (feature_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="特征不存在")
        enabled = row["schedule_enabled"] if body.enabled is None else int(body.enabled)
        s_type = body.schedule_type or row["schedule_type"]
        if s_type not in ("daily", "weekly", "interval"):
            raise HTTPException(status_code=400, detail="调度类型无效")
        s_time = body.schedule_time or row["schedule_time"]
        s_weekday = body.schedule_weekday if body.schedule_weekday is not None else row["schedule_weekday"]
        s_interval = body.schedule_interval_minutes if body.schedule_interval_minutes is not None else row["schedule_interval_minutes"]
        next_run = compute_next_run(s_type, s_time, s_weekday, s_interval) if enabled else None
        conn.execute(
            "UPDATE feature_definitions SET schedule_enabled = ?, schedule_type = ?, "
            "schedule_time = ?, schedule_weekday = ?, schedule_interval_minutes = ?, "
            "next_run_at = ?, updated_at = ? WHERE id = ?",
            (enabled, s_type, s_time, s_weekday, s_interval, next_run, now_iso(), feature_id),
        )
        result = _load_feature(conn, feature_id)
    return result  # type: ignore[return-value]


@router.post("/features/{feature_id}/duplicate", status_code=status.HTTP_201_CREATED)
def duplicate_feature(
    feature_id: int,
    user: dict[str, Any] = Depends(require("action:features:create")),
) -> dict[str, Any]:
    """Copy a feature definition into a new one owned by the current user."""
    with connect() as conn:
        row = conn.execute("SELECT * FROM feature_definitions WHERE id = ?", (feature_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="特征不存在")
        base = f"{row['name']}（副本）"
        name = base
        suffix = 2
        while conn.execute("SELECT 1 FROM feature_definitions WHERE name = ?", (name,)).fetchone():
            name = f"{base}{suffix}"
            suffix += 1
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO feature_definitions "
            "(name, category, subcategory, data_source_id, value_column, sql_text, target_table, batch_date, "
            " dimensions, description, owner_id, is_active, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                name, row["category"],
                row["subcategory"] if "subcategory" in row.keys() else "",
                row["data_source_id"], row["value_column"],
                row["sql_text"], row["target_table"], row["batch_date"],
                row["dimensions"] if "dimensions" in row.keys() else "cust_no,dt",
                row["description"], user["id"], row["is_active"], ts, ts,
            ),
        )
        result = _load_feature(conn, int(cursor.lastrowid))
    return result  # type: ignore[return-value]


@router.delete("/features/{feature_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_feature(
    feature_id: int,
    user: dict[str, Any] = Depends(require("action:features:delete")),
) -> Response:
    del user
    with connect() as conn:
        cursor = conn.execute("DELETE FROM feature_definitions WHERE id = ?", (feature_id,))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="特征不存在")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/features/{feature_id}/builds")
def list_feature_builds(
    feature_id: int,
    user: dict[str, Any] = Depends(require("action:features:view")),
) -> list[dict[str, Any]]:
    del user
    with connect() as conn:
        rows = conn.execute(
            "SELECT b.*, u.name AS builder_name FROM feature_builds b "
            "LEFT JOIN users u ON u.id = b.built_by WHERE b.feature_id = ? "
            "ORDER BY b.created_at DESC, b.id DESC LIMIT 50",
            (feature_id,),
        ).fetchall()
        return [
            {
                "id": row["id"],
                "featureId": row["feature_id"],
                "featureName": row["feature_name"],
                "batchDate": row["batch_date"],
                "status": row["status"],
                "rowCount": row["row_count"],
                "error": row["error"],
                "sqlText": row["sql_text"],
                "elapsedMs": row["elapsed_ms"],
                "builderName": row["builder_name"] or "已注销用户",
                "buildTrigger": row["build_trigger"] if "build_trigger" in row.keys() else "manual",
                "createdAt": row["created_at"],
            }
            for row in rows
        ]


@router.post("/features/{feature_id}/build")
def build_feature(
    feature_id: int,
    body: FeatureBuildRequest,
    user: dict[str, Any] = Depends(require("action:features:build")),
) -> dict[str, Any]:
    """Wrap the feature SQL as INSERT OVERWRITE ... SELECT and run it on the warehouse."""
    success, payload = run_feature_build(feature_id, body.batch_date, user, trigger="manual")
    if not success:
        raise HTTPException(status_code=payload.get("status_code", 400),
                            detail=(payload.get("error") or {}).get("message", "特征构建失败"))
    return payload
