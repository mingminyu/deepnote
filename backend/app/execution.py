"""Execution backends for analysis notebook cells.

* Python cells run in one persistent subprocess per notebook (a real REPL-like
  session: variables survive across cells) driven by ``kernel_runner.py``.
* SQL cells are submitted through impyla for Impala / Hive data sources, with
  an EXPLAIN preflight and bounded retries. Other source types are reported as
  structured "not supported" results until their drivers are added.
"""

from __future__ import annotations

import json
import queue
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

_EXEC_TIMEOUT = 90  # wall-clock guard for a single cell
_SQL_MAX_ROWS = 1000


def _lock_for(notebook_id: int) -> threading.Lock:
    with _EXEC_LOCK_GUARD:
        return _EXEC_LOCKS.setdefault(notebook_id, threading.Lock())


# --------------------------------------------------------------------------- #
# Kernel discovery
# --------------------------------------------------------------------------- #
def discover_kernels() -> list[dict[str, str]]:
    """Return selectable Python interpreters; the first entry is auto-detect."""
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
    for system_path in (
        "/opt/homebrew/bin/python3",
        "/usr/local/bin/python3",
        "/usr/bin/python3",
    ):
        if Path(system_path).is_file():
            candidates.append((system_path, f"系统 Python ({Path(system_path).parent.name})"))

    for path, name in candidates:
        if path in seen:
            continue
        seen.add(path)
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


def execute_python(notebook_id: int, kernel: str, code: str) -> dict[str, Any]:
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
        try:
            kind, value = result_queue.get(timeout=_EXEC_TIMEOUT)
        except queue.Empty:
            _stop_session(notebook_id)
            return {
                "ok": False,
                "execution_count": 0,
                "outputs": _error_outputs(
                    "TimeoutError", f"内核执行超过 {_EXEC_TIMEOUT} 秒，会话已重启"
                ),
            }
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


def _sql_error(stage: str, message: str, retries: int) -> dict[str, Any]:
    return {
        "ok": False,
        "columns": [],
        "rows": [],
        "row_count": 0,
        "truncated": False,
        "elapsed_ms": 0,
        "finished_at": datetime.now().isoformat(timespec="seconds"),
        "explain_ok": False,
        "retries": retries,
        "error": {"stage": stage, "message": message},
    }


def execute_sql(
    ds_row: Any,
    statement: str,
    explain: bool = True,
    max_retries: int = 3,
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

    extra: dict[str, Any] = {}
    try:
        extra = json.loads(ds_row["extra"] or "{}")
    except json.JSONDecodeError:
        extra = {}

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

        def run(statement_text: str) -> tuple[list[str], list[list[Any]]]:
            cursor.execute(statement_text)
            if not cursor.description:
                return [], []
            columns = [str(column[0]) for column in cursor.description]
            rows = [
                [_sql_value(cell) for cell in row] for row in cursor.fetchall()
            ]
            return columns, rows

        if explain:
            preflight = statement.strip().rstrip(";")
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
            "rows": rows[:_SQL_MAX_ROWS],
            "row_count": len(rows),
            "truncated": len(rows) > _SQL_MAX_ROWS,
            "elapsed_ms": elapsed_ms,
            "finished_at": datetime.now().isoformat(timespec="seconds"),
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
