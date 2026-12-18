"""Execution backends for analysis notebook cells.

* Python cells run in one persistent subprocess per notebook (a real REPL-like
  session: variables survive across cells) driven by ``kernel_runner.py``.
* SQL cells are submitted through impyla for Impala / Hive data sources, with
  an EXPLAIN preflight and bounded retries. Other source types are reported as
  structured "not supported" results until their drivers are added.
"""

from __future__ import annotations

import json
import os
import queue
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
from datetime import date, datetime, time as time_type
from decimal import Decimal
from pathlib import Path
from typing import Any

from .auth import decrypt_password

_RUNNER = Path(__file__).with_name("kernel_runner.py")
_BACKEND_ROOT = Path(__file__).resolve().parents[1]

_SESSIONS: dict[int, dict[str, Any]] = {}
_SESSION_LOCK = threading.Lock()
_EXEC_LOCKS: dict[int, threading.Lock] = {}
_EXEC_LOCK_GUARD = threading.Lock()

# SQL 单元默认自动追加 LIMIT 500；解除限制后仍保留一个展示上限，
# 避免误执行无 LIMIT 的大查询把浏览器与后端内存打满。
_SQL_DEFAULT_LIMIT = 500
_SQL_MAX_ROWS = 10000
_SQL_LIMIT_RE = re.compile(r"\blimit\b", re.IGNORECASE)


def _timestamp() -> str:
    """Local timestamp with millisecond precision: 2001-01-01 13:00:00.123."""
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]


def _lock_for(notebook_id: int) -> threading.Lock:
    with _EXEC_LOCK_GUARD:
        return _EXEC_LOCKS.setdefault(notebook_id, threading.Lock())


# --------------------------------------------------------------------------- #
# Kernel discovery
# --------------------------------------------------------------------------- #
def _jupyter_kernelspecs() -> list[tuple[str, str]]:
    """Enumerate local Jupyter kernelspecs as (interpreter_path, display_name)."""
    specs: list[tuple[str, str]] = []

    # Preferred: ask the local jupyter CLI for every registered kernelspec
    # (covers conda envs and non-default install locations).
    jupyter_bin = shutil.which("jupyter")
    if jupyter_bin:
        try:
            proc = subprocess.run(
                [jupyter_bin, "kernelspec", "list", "--json"],
                capture_output=True,
                text=True,
                timeout=10,
            )
            data = json.loads(proc.stdout or "{}")
            for entry in (data.get("kernelspecs") or {}).values():
                spec = entry.get("spec") or {}
                argv = spec.get("argv") or []
                interpreter = str(argv[0]) if argv else ""
                if "python" not in Path(interpreter).name.lower():
                    continue
                name = str(spec.get("display_name") or "")
                if name:
                    specs.append((interpreter, name))
        except (OSError, ValueError, subprocess.SubprocessError):
            specs = []

    if specs:
        return specs

    # Fallback: scan the standard kernelspec directories.
    search_dirs: list[Path] = []
    env_path = os.environ.get("JUPYTER_PATH")
    if env_path:
        search_dirs.extend(Path(p) / "kernels" for p in env_path.split(os.pathsep) if p)
    search_dirs.extend(
        [
            Path.home() / "Library" / "Jupyter" / "kernels",
            Path.home() / ".local" / "share" / "jupyter" / "kernels",
            Path(sys.prefix) / "share" / "jupyter" / "kernels",
            Path("/usr/local/share/jupyter/kernels"),
            Path("/usr/share/jupyter/kernels"),
        ]
    )
    seen_dirs: set[Path] = set()
    for base in search_dirs:
        if not base.is_dir() or base in seen_dirs:
            continue
        seen_dirs.add(base)
        for spec_dir in sorted(base.iterdir()):
            kernel_json = spec_dir / "kernel.json"
            if not kernel_json.is_file():
                continue
            try:
                spec = json.loads(kernel_json.read_text(encoding="utf-8"))
                argv = spec.get("argv") or []
                interpreter = str(argv[0]) if argv else ""
                if "python" not in Path(interpreter).name.lower():
                    continue
                name = str(spec.get("display_name") or spec_dir.name)
                specs.append((interpreter, name))
            except (OSError, ValueError, KeyError, IndexError):
                continue
    return specs


def discover_kernels() -> list[dict[str, str]]:
    """Return selectable Python interpreters; the first entry is auto-detect.

    Local Jupyter kernelspecs (``jupyter kernelspec list`` equivalents) are
    listed first, then well-known virtualenvs. System interpreters are not
    listed.
    """
    default_path = str(Path(sys.executable))
    kernels: list[dict[str, str]] = [
        {
            "id": "",
            "name": "默认（自动探测）",
            "path": default_path,
            "isDefault": "true",
        }
    ]
    seen = {default_path}
    seen_names = {"默认（自动探测）"}

    for interpreter, name in _jupyter_kernelspecs():
        if interpreter in seen or name in seen_names:
            continue
        seen.add(interpreter)
        seen_names.add(name)
        kernels.append(
            {"id": interpreter, "name": name, "path": interpreter, "isDefault": "false"}
        )

    candidates: list[tuple[str, str]] = [
        (str(_BACKEND_ROOT / ".venv" / "bin" / "python"), "Deepnote 后端环境"),
    ]
    home = Path.home()
    for base_name in (".venvs", "virtualenvs", "venvs"):
        base = home / base_name
        if not base.is_dir():
            continue
        for env in sorted(base.iterdir()):
            if not env.is_dir():
                continue
            for rel in ("bin/python", "bin/python3"):
                candidate = env / rel
                if candidate.is_file():
                    candidates.append((str(candidate), env.name))
                    break

    for path, name in candidates:
        if path in seen or name in seen_names:
            continue
        seen.add(path)
        seen_names.add(name)
        kernels.append(
            {"id": path, "name": name, "path": path, "isDefault": "false"}
        )
    return kernels


# --------------------------------------------------------------------------- #
# Python cell execution
# --------------------------------------------------------------------------- #
def _stop_session(notebook_id: int) -> None:
    with _SESSION_LOCK:
        entry = _SESSIONS.pop(notebook_id, None)
    if not entry:
        return
    proc = entry["proc"]
    if proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=3)
        except (subprocess.TimeoutExpired, OSError):
            try:
                proc.kill()
            except OSError:
                pass


def _ensure_session(notebook_id: int, kernel: str) -> Any:
    python = kernel or sys.executable
    with _SESSION_LOCK:
        entry = _SESSIONS.get(notebook_id)
        if (
            entry
            and entry["kernel"] == python
            and entry["proc"].poll() is None
        ):
            return entry["proc"]
    _stop_session(notebook_id)
    try:
        proc = subprocess.Popen(
            [python, "-u", str(_RUNNER)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            bufsize=1,
            cwd=str(_BACKEND_ROOT),
        )
    except (OSError, ValueError) as exc:
        raise RuntimeError(f"无法启动内核 {python}: {exc}") from exc
    with _SESSION_LOCK:
        _SESSIONS[notebook_id] = {"proc": proc, "kernel": python}
    return proc


def _error_outputs(ename: str, evalue: str, traceback_text: str = "") -> list[dict[str, Any]]:
    return [
        {
            "output_type": "error",
            "ename": ename,
            "evalue": evalue,
            "traceback": traceback_text,
        }
    ]


def _execute_python_impl(notebook_id: int, kernel: str, code: str) -> dict[str, Any]:
    """Run one cell in the notebook's persistent Python session."""
    if not code.strip():
        return {"ok": True, "execution_count": 0, "outputs": []}

    with _lock_for(notebook_id):
        proc = _ensure_session(notebook_id, kernel)
        request = json.dumps({"code": code}, ensure_ascii=False) + "\n"

        def send(target: Any) -> None:
            target.stdin.write(request)
            target.stdin.flush()

        try:
            send(proc)
        except (BrokenPipeError, OSError):
            _stop_session(notebook_id)
            proc = _ensure_session(notebook_id, kernel)
            try:
                send(proc)
            except (BrokenPipeError, OSError) as exc:
                return {
                    "ok": False,
                    "execution_count": 0,
                    "outputs": _error_outputs("KernelError", str(exc)),
                }

        result_queue: queue.Queue[tuple[str, Any]] = queue.Queue()

        def reader() -> None:
            try:
                result_queue.put(("line", proc.stdout.readline()))
            except BaseException as exc:  # pragma: no cover - defensive
                result_queue.put(("error", str(exc)))

        threading.Thread(target=reader, daemon=True).start()
        # 单元格执行不设超时：长时间运行的任务由用户点「停止」主动中断。
        kind, value = result_queue.get()
        if kind == "error" or not value:
            _stop_session(notebook_id)
            return {
                "ok": False,
                "execution_count": 0,
                "outputs": _error_outputs(
                    "KernelError", value or "内核进程无响应，会话已重启"
                ),
            }
        try:
            return json.loads(value)
        except json.JSONDecodeError as exc:
            return {
                "ok": False,
                "execution_count": 0,
                "outputs": _error_outputs("ProtocolError", f"内核返回格式异常: {exc}"),
            }


def execute_python(notebook_id: int, kernel: str, code: str) -> dict[str, Any]:
    """Run one cell, annotating the result with timestamps and duration."""
    started_at = _timestamp()
    started = time.perf_counter()
    result = _execute_python_impl(notebook_id, kernel, code)
    result.setdefault("started_at", started_at)
    result["finished_at"] = _timestamp()
    result["duration_ms"] = round((time.perf_counter() - started) * 1000, 1)
    return result


def interrupt_python(notebook_id: int) -> bool:
    """Interrupt the cell currently running in a notebook's kernel.

    Sends SIGINT to the persistent runner, which converts it into a
    ``KeyboardInterrupt`` cell error while keeping variables intact. Returns
    ``False`` when there is no live kernel to interrupt.
    """
    with _SESSION_LOCK:
        entry = _SESSIONS.get(notebook_id)
    if not entry or entry["proc"].poll() is not None:
        return False
    try:
        entry["proc"].send_signal(signal.SIGINT)
        return True
    except (OSError, ValueError, ProcessLookupError):
        return False


def stop_session(notebook_id: int) -> None:
    """Terminate the Python session belonging to one notebook."""
    _stop_session(notebook_id)


def stop_all_sessions() -> None:
    for notebook_id in list(_SESSIONS):
        _stop_session(notebook_id)


# --------------------------------------------------------------------------- #
# SQL cell execution (impyla)
# --------------------------------------------------------------------------- #
def _sql_value(value: Any) -> Any:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, (datetime, date, time_type)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (bytes, bytearray)):
        return bytes(value).decode("utf-8", errors="replace")
    return str(value)


def _has_sql_limit(statement: str) -> bool:
    """Detect an explicit LIMIT outside comments and string literals."""
    cleaned = re.sub(r"--[^\n]*", " ", statement)
    cleaned = re.sub(r"/\*.*?\*/", " ", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"'(?:''|[^'])*'", "''", cleaned)
    return bool(_SQL_LIMIT_RE.search(cleaned))


def _prepare_sql(statement: str, unlimited_rows: bool) -> tuple[str, int | None]:
    """Return the SQL to run and the auto-applied LIMIT (if any)."""
    text = statement.strip().rstrip(";").rstrip()
    if not unlimited_rows and not _has_sql_limit(text):
        # 换行追加，避免原语句末尾的 -- 行注释把 LIMIT 吞掉。
        return f"{text}\nLIMIT {_SQL_DEFAULT_LIMIT}", _SQL_DEFAULT_LIMIT
    return text, None


def _sql_error(stage: str, message: str, retries: int) -> dict[str, Any]:
    return {
        "ok": False,
        "columns": [],
        "rows": [],
        "row_count": 0,
        "truncated": False,
        "max_rows": _SQL_MAX_ROWS,
        "applied_limit": None,
        "elapsed_ms": 0,
        "finished_at": _timestamp(),
        "explain_ok": False,
        "retries": retries,
        "error": {"stage": stage, "message": message},
    }


def impala_connect_params(ds_row: Any) -> dict[str, Any]:
    """Build impyla connection kwargs shared by SQL execution and DESCRIBE."""
    extra: dict[str, Any] = {}
    try:
        extra = json.loads(ds_row["extra"] or "{}")
    except json.JSONDecodeError:
        extra = {}

    source_type = ds_row["type"]
    params: dict[str, Any] = {
        "host": ds_row["host"],
        "port": ds_row["port"],
        "auth_mechanism": extra.get("auth_mechanism")
        or ("NOSASL" if source_type == "hive" else "PLAIN"),
    }
    if ds_row["username"]:
        params["user"] = ds_row["username"]
    if ds_row["password_enc"]:
        params["password"] = decrypt_password(ds_row["password_enc"])
    if extra.get("database"):
        params["database"] = extra["database"]
    if extra.get("timeout"):
        try:
            params["timeout"] = int(extra["timeout"])
        except (TypeError, ValueError):
            pass
    if extra.get("kerberos_service_name"):
        params["kerberos_service_name"] = extra["kerberos_service_name"]
    return params


def describe_table(
    ds_row: Any,
    database_name: str,
    table_name: str,
) -> dict[str, Any]:
    """Run `DESCRIBE [db.]table` and return column name/type/comment rows.

    Used by the data dictionary to auto-fill fields from a real table. Only
    Impala / Hive connections are supported (same driver as SQL cells).
    """
    source_type = ds_row["type"]
    if source_type not in ("impala", "hive"):
        return {
            "ok": False,
            "error": f"暂不支持 {source_type.upper()} 数据源；DESCRIBE 仅支持 Impala / Hive",
        }
    try:
        from impala.dbapi import connect as impala_connect
    except ImportError:
        return {
            "ok": False,
            "error": "未安装 impyla，请在后端虚拟环境执行 pip install impyla 后重试",
        }

    database = (database_name or "").strip()
    table = table_name.strip()
    if not table:
        return {"ok": False, "error": "表名不能为空"}
    qualified = f"{database}.{table}" if database else table

    connection = None
    cursor = None
    try:
        try:
            connection = impala_connect(**impala_connect_params(ds_row))
            cursor = connection.cursor()
        except Exception as exc:
            return {"ok": False, "error": f"连接数据源失败：{exc}"}

        try:
            cursor.execute(f"DESCRIBE {qualified}")
            columns = [str(column[0]) for column in (cursor.description or [])]
            raw_rows = cursor.fetchall()
        except Exception as exc:
            return {"ok": False, "error": f"DESCRIBE {qualified} 失败：{exc}"}

        # DESCRIBE returns three columns: name, type, comment. Hive appends a
        # "# Partition Information" section with repeated partition columns;
        # detect it to flag partition columns and stop at the detail section.
        fields: list[dict[str, Any]] = []
        seen: set[str] = set()
        in_partition_section = False
        for row in raw_rows:
            values = [_sql_value(cell) for cell in row]
            name = str(values[0]).strip() if len(values) > 0 and values[0] is not None else ""
            if not name:
                continue
            if name.startswith("#"):
                lowered = name.lower()
                if "partition information" in lowered or "partitioning information" in lowered:
                    in_partition_section = True
                    continue
                # "# Detailed Table Information" and other sections end columns.
                break
            key = name.lower()
            if key in seen:
                continue
            data_type = str(values[1]).strip() if len(values) > 1 and values[1] is not None else ""
            comment = str(values[2]).strip() if len(values) > 2 and values[2] is not None else ""
            seen.add(key)
            fields.append(
                {
                    "field_name": name,
                    "field_type": data_type,
                    "description": comment,
                    "is_partition": in_partition_section,
                }
            )

        # Fetch table-level comment and owner via DESCRIBE FORMATTED (best effort).
        # Hive/Impala print "Comment: ..." and "Owner: ..." as formatted rows.
        description = ""
        owner = ""
        try:
            cursor.execute(f"DESCRIBE FORMATTED {qualified}")
            for row in cursor.fetchall():
                values = [_sql_value(cell) for cell in row]
                key = str(values[0]).strip() if values and values[0] is not None else ""
                value = (
                    str(values[1]).strip()
                    if len(values) > 1 and values[1] is not None
                    else ""
                )
                normalized = key.rstrip(":").strip().lower()
                if normalized == "comment" and not description:
                    description = value
                elif normalized == "owner" and not owner:
                    owner = value
        except Exception:
            pass

        return {
            "ok": True,
            "columns": columns,
            "fields": fields,
            "description": description,
            "owner": owner,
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


def _parse_partition_spec(spec: str) -> dict[str, str]:
    """Parse ``dt=20261217/hr=08`` into ``{'dt': '20261217', 'hr': '08'}``.

    A bare value (no ``=``) is returned as ``{'__partition__': value}``.
    """
    parsed: dict[str, str] = {}
    for part in spec.split("/"):
        if "=" in part:
            key, value = part.split("=", 1)
        else:
            key, value = "__partition__", part
        key, value = key.strip(), value.strip()
        if key:
            parsed[key] = value
    return parsed


def show_partitions(
    ds_row: Any,
    database_name: str,
    table_name: str,
) -> dict[str, Any]:
    """Run `SHOW PARTITIONS [db.]table` and derive partition metadata.

    Returns is_partition / partition_count / latest / earliest partition and
    one row per partition (name + row count). Row counts are computed in a
    single ``GROUP BY`` over the partition columns when the spec format allows
    it; otherwise they stay ``None``. Only Impala / Hive are supported.
    """
    source_type = ds_row["type"]
    if source_type not in ("impala", "hive"):
        return {
            "ok": False,
            "error": f"暂不支持 {source_type.upper()} 数据源；SHOW PARTITIONS 仅支持 Impala / Hive",
        }
    try:
        from impala.dbapi import connect as impala_connect
    except ImportError:
        return {"ok": False, "error": "未安装 impyla，请在后端虚拟环境执行 pip install impyla 后重试"}

    database = (database_name or "").strip()
    table = table_name.strip()
    if not table:
        return {"ok": False, "error": "表名不能为空"}
    qualified = f"{database}.{table}" if database else table

    connection = None
    cursor = None
    try:
        try:
            connection = impala_connect(**impala_connect_params(ds_row))
            cursor = connection.cursor()
        except Exception as exc:
            return {"ok": False, "error": f"连接数据源失败：{exc}"}

        try:
            cursor.execute(f"SHOW PARTITIONS {qualified}")
            raw_rows = cursor.fetchall()
        except Exception as exc:
            return {"ok": False, "error": f"SHOW PARTITIONS {qualified} 失败：{exc}"}

        # Preserve order from the engine (usually ascending); keep raw spec for display.
        specs: list[str] = []
        for row in raw_rows:
            if not row:
                continue
            value = _sql_value(row[0])
            spec = str(value).strip() if value is not None else ""
            if spec and spec not in specs:
                specs.append(spec)

        parsed = [_parse_partition_spec(spec) for spec in specs]
        # Partition columns = keys common to every spec, in first-spec order.
        partition_columns: list[str] = []
        if parsed and all(parsed):
            first_keys = list(parsed[0].keys())
            for key in first_keys:
                if all(key in item for item in parsed):
                    partition_columns.append(key)
            partition_columns = [c for c in partition_columns if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", c)]

        # Compute row counts per partition in one GROUP BY query.
        counts: dict[tuple[str, ...], int] = {}
        count_error = ""
        if specs and partition_columns and partition_columns != ["__partition__"]:
            select_cols = ", ".join(partition_columns)
            try:
                cursor.execute(
                    f"SELECT {select_cols}, COUNT(*) FROM {qualified} GROUP BY {select_cols}"
                )
                for row in cursor.fetchall():
                    values = tuple(
                        "" if cell is None else str(_sql_value(cell))
                        for cell in row[:-1]
                    )
                    try:
                        counts[values] = int(row[-1])
                    except (TypeError, ValueError):
                        counts[values] = 0
            except Exception as exc:
                count_error = f"分区数据量统计失败：{exc}"

        partitions: list[dict[str, Any]] = []
        for spec, item in zip(specs, parsed):
            key = tuple("" if item.get(col) is None else str(item.get(col, "")) for col in partition_columns)
            partitions.append(
                {
                    "name": spec,
                    "rowCount": counts.get(key) if partition_columns else None,
                }
            )

        return {
            "ok": True,
            "isPartition": bool(specs),
            "partitionCount": len(specs),
            "latestPartition": specs[-1] if specs else "",
            "earliestPartition": specs[0] if specs else "",
            "partitions": partitions,
            "partitionColumns": partition_columns,
            "countError": count_error,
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


def execute_sql(
    ds_row: Any,
    statement: str,
    explain: bool = True,
    max_retries: int = 3,
    unlimited_rows: bool = False,
) -> dict[str, Any]:
    """Run a SQL cell against an Impala/Hive data source via impyla."""
    source_type = ds_row["type"]
    if source_type not in ("impala", "hive"):
        return _sql_error(
            "validate",
            f"暂不支持 {source_type.upper()} 数据源；当前仅 Impala / Hive 可执行 SQL 单元",
            0,
        )
    try:
        from impala.dbapi import connect as impala_connect
    except ImportError:
        return _sql_error(
            "driver",
            "未安装 impyla，请在后端虚拟环境执行 pip install impyla 后重试",
            0,
        )

    params = impala_connect_params(ds_row)

    retries = 0
    connection = None
    cursor = None
    started = time.perf_counter()
    try:
        try:
            connection = impala_connect(**params)
            cursor = connection.cursor()
        except Exception as exc:
            return _sql_error("connect", str(exc), retries)

        prepared, applied_limit = _prepare_sql(statement, unlimited_rows)
        effective_max_rows = applied_limit or _SQL_MAX_ROWS
        fetched: list[list[Any]] = []

        def run(statement_text: str) -> tuple[list[str], list[list[Any]]]:
            cursor.execute(statement_text)
            fetched.clear()
            if not cursor.description:
                return [], []
            columns = [str(column[0]) for column in cursor.description]
            fetched.extend(
                [_sql_value(cell) for cell in row]
                for row in cursor.fetchmany(effective_max_rows + 1)
            )
            return columns, fetched

        if explain:
            preflight = prepared
            while True:
                try:
                    run("EXPLAIN " + preflight)
                    break
                except Exception as exc:
                    retries += 1
                    if retries > max_retries:
                        return _sql_error("explain", str(exc), retries)
                    time.sleep(0.4)

        exec_retries = 0
        while True:
            try:
                columns, rows = run(statement)
                break
            except Exception as exc:
                exec_retries += 1
                if exec_retries > max_retries:
                    return _sql_error("execute", str(exc), exec_retries)
                time.sleep(0.4)

        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        return {
            "ok": True,
            "columns": columns,
            "rows": rows[:effective_max_rows],
            "row_count": len(rows[:effective_max_rows]),
            "truncated": len(rows) > effective_max_rows,
            "max_rows": effective_max_rows,
            "applied_limit": applied_limit,
            "elapsed_ms": elapsed_ms,
            "finished_at": _timestamp(),
            "explain_ok": explain,
            "retries": retries,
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
