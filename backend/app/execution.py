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
from typing import Any, Callable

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
def _env_python_paths(env: Path) -> list[Path]:
    """Existing Python executables inside a virtualenv / conda environment root."""
    rels = (
        ("python.exe", "Scripts/python.exe")
        if os.name == "nt"
        else ("bin/python", "bin/python3")
    )
    return [env / rel for rel in rels if (env / rel).is_file()]


def _resolve_interpreter(raw: str, resource_dir: str | None = None) -> str:
    """Resolve a kernelspec ``argv[0]`` (often bare ``python``) to an absolute path.

    conda kernelspecs typically declare ``argv[0] = "python"`` and live at
    ``<env>/share/jupyter/kernels/<name>``; launching that bare name from the
    backend cwd would pick up whatever ``python`` is on PATH instead of the
    conda environment, so we walk up from ``resource_dir`` to find the env root.
    """
    raw = (raw or "").strip()
    if not raw:
        return ""
    direct = Path(raw)
    if direct.is_absolute():
        return str(direct) if direct.is_file() else ""
    if resource_dir and direct.name.lower().startswith("python"):
        base = Path(resource_dir).resolve()
        for parent in (base, *base.parents):
            found = _env_python_paths(parent)
            if found:
                return str(found[0])
            if len(parent.parts) <= 1:
                break
    which = shutil.which(raw)
    if which:
        resolved = Path(which).resolve()
        return str(resolved) if resolved.is_file() else ""
    return ""


def _jupyter_kernelspecs() -> list[tuple[str, str]]:
    """Enumerate local Jupyter kernelspecs as (absolute_interpreter_path, display_name)."""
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
                interpreter = _resolve_interpreter(
                    str(argv[0]) if argv else "", entry.get("resource_dir")
                )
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
                interpreter = _resolve_interpreter(
                    str(argv[0]) if argv else "", str(spec_dir)
                )
                if "python" not in Path(interpreter).name.lower():
                    continue
                name = str(spec.get("display_name") or spec_dir.name)
                specs.append((interpreter, name))
            except (OSError, ValueError, KeyError, IndexError):
                continue
    return specs


def _conda_candidates() -> list[tuple[str, str]]:
    """Return (absolute_python, display_name) for conda base and named envs."""
    result: list[tuple[str, str]] = []
    seen: set[Path] = set()

    def add_env(env: Path, name: str) -> None:
        key = env.resolve()
        if key in seen:
            return
        pythons = _env_python_paths(env)
        if not pythons:
            return
        seen.add(key)
        result.append((str(pythons[0]), name))

    holders: list[Path] = []
    conda_exe = os.environ.get("CONDA_EXE")
    if conda_exe and Path(conda_exe).is_file():
        holders.append(Path(conda_exe).resolve().parent.parent)
    conda_bin = shutil.which("conda")
    if conda_bin:
        holders.append(Path(conda_bin).resolve().parent.parent)
    home = Path.home()
    for base in (
        home / "miniconda3",
        home / "anaconda3",
        home / "miniforge3",
        home / "mambaforge",
        home / "AppData" / "Local" / "miniconda3",
        home / "AppData" / "Local" / "anaconda3",
        Path("C:/ProgramData/miniconda3"),
        Path("C:/ProgramData/anaconda3"),
        Path("/opt/conda"),
    ):
        if base.is_dir():
            holders.append(base)

    for holder in holders:
        add_env(holder, f"{holder.name} (conda)")
        envs_dir = holder / "envs"
        if envs_dir.is_dir():
            for env in sorted(envs_dir.iterdir()):
                if env.is_dir():
                    add_env(env, env.name)

    prefix = os.environ.get("CONDA_PREFIX")
    if prefix:
        add_env(Path(prefix), f"{Path(prefix).name} (conda)")
    other_envs = home / "AppData" / "Local" / "conda" / "conda" / "envs"
    if other_envs.is_dir():
        for env in sorted(other_envs.iterdir()):
            if env.is_dir():
                add_env(env, env.name)
    return result


def discover_kernels() -> list[dict[str, str]]:
    """Return selectable Python interpreters; the first entry is auto-detect.

    conda environments are listed first, followed by Jupyter kernelspecs and
    well-known virtualenvs. Every entry uses an absolute interpreter path so
    the kernel subprocess always runs with the packages of the chosen env.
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

    candidates: list[tuple[str, str]] = _conda_candidates()
    backend_venv = next(
        (str(p) for p in _env_python_paths(_BACKEND_ROOT / ".venv")), None
    )
    if backend_venv:
        candidates.append((backend_venv, "Deepnote 后端环境"))

    home = Path.home()
    for base_name in (".venvs", "virtualenvs", "venvs"):
        base = home / base_name
        if not base.is_dir():
            continue
        for env in sorted(base.iterdir()):
            if not env.is_dir():
                continue
            for p in _env_python_paths(env):
                candidates.append((str(p), env.name))
                break

    for interpreter, name in _jupyter_kernelspecs():
        candidates.append((interpreter, name))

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


def _session_reader(
    proc: Any,
    responses: "queue.Queue[tuple[str, Any]]",
    state: dict[str, Any],
    state_lock: threading.Lock,
) -> None:
    """The single stdout reader for one kernel session.

    Every execution and completion request shares this reader: spawning a new
    reader per request leaves previous readers blocked on ``proc.stdout``, so
    two threads compete for the same protocol line and one request hangs forever.
    """
    try:
        for line in proc.stdout:
            try:
                frame = json.loads(line)
            except json.JSONDecodeError:
                responses.put(("line", line))
                continue
            if isinstance(frame, dict) and frame.get("action") == "stream":
                with state_lock:
                    callback = state["callback"]
                if callback is not None:
                    try:
                        callback(
                            str(frame.get("name") or "stdout"),
                            str(frame.get("text") or ""),
                        )
                    except Exception:  # pragma: no cover - never break the kernel
                        pass
                continue
            responses.put(("line", line))
    except BaseException as exc:  # pragma: no cover - defensive
        responses.put(("error", str(exc)))
    else:
        responses.put(("error", "内核进程无响应，会话已重启"))


def _ensure_session(notebook_id: int, kernel: str) -> dict[str, Any]:
    python = kernel or sys.executable
    if python in ("python", "python3"):
        specs = _jupyter_kernelspecs()
        if specs:
            python = specs[0][0]
    elif not Path(python).is_absolute():
        python = _resolve_interpreter(python) or sys.executable
    with _SESSION_LOCK:
        entry = _SESSIONS.get(notebook_id)
        if (
            entry
            and entry["kernel"] == python
            and entry["proc"].poll() is None
        ):
            return entry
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
    entry: dict[str, Any] = {
        "proc": proc,
        "kernel": python,
        "responses": queue.Queue(),
        "state": {"callback": None},
        "state_lock": threading.Lock(),
    }
    with _SESSION_LOCK:
        _SESSIONS[notebook_id] = entry
    threading.Thread(
        target=_session_reader,
        args=(proc, entry["responses"], entry["state"], entry["state_lock"]),
        daemon=True,
    ).start()
    return entry


def _error_outputs(ename: str, evalue: str, traceback_text: str = "") -> list[dict[str, Any]]:
    return [
        {
            "output_type": "error",
            "ename": ename,
            "evalue": evalue,
            "traceback": traceback_text,
        }
    ]


def _execute_python_impl(
    notebook_id: int,
    kernel: str,
    code: str,
    on_stream: Callable[[str, str], None] | None = None,
) -> dict[str, Any]:
    """Run one cell in the notebook's persistent Python session."""
    if not code.strip():
        return {"ok": True, "execution_count": 0, "outputs": []}

    with _lock_for(notebook_id):
        entry = _ensure_session(notebook_id, kernel)
        proc = entry["proc"]
        request = json.dumps({"code": code}, ensure_ascii=False) + "\n"

        def send(target: Any) -> None:
            target.stdin.write(request)
            target.stdin.flush()

        try:
            send(proc)
        except (BrokenPipeError, OSError):
            _stop_session(notebook_id)
            entry = _ensure_session(notebook_id, kernel)
            proc = entry["proc"]
            try:
                send(proc)
            except (BrokenPipeError, OSError) as exc:
                return {
                    "ok": False,
                    "execution_count": 0,
                    "outputs": _error_outputs("KernelError", str(exc)),
                }

        with entry["state_lock"]:
            entry["state"]["callback"] = on_stream
        # 单元格执行不设超时：长时间运行的任务由用户点「停止」主动中断。
        try:
            kind, value = entry["responses"].get()
        finally:
            with entry["state_lock"]:
                entry["state"]["callback"] = None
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


def complete_python(
    notebook_id: int, kernel: str, code: str, cursor: int
) -> dict[str, Any]:
    """Ask the notebook's persistent Python kernel for Jupyter-style completions.

    Acquires the per-notebook execution lock with a short timeout so typing
    never stalls while a long-running cell is active. A completion timeout
    restarts the session to prevent stdout protocol desynchronisation.
    """
    cursor = max(0, min(int(cursor), len(code)))
    empty = {"completions": [], "start": cursor, "end": cursor, "engine": "busy"}
    lock = _lock_for(notebook_id)
    if not lock.acquire(timeout=0.3):
        return empty
    try:
        entry = _ensure_session(notebook_id, kernel)
        proc = entry["proc"]
        request = (
            json.dumps(
                {"action": "complete", "code": code, "cursor": cursor},
                ensure_ascii=False,
            )
            + "\n"
        )

        def send(target: Any) -> None:
            target.stdin.write(request)
            target.stdin.flush()

        try:
            send(proc)
        except (BrokenPipeError, OSError):
            _stop_session(notebook_id)
            entry = _ensure_session(notebook_id, kernel)
            proc = entry["proc"]
            try:
                send(proc)
            except (BrokenPipeError, OSError):
                return empty

        try:
            kind, value = entry["responses"].get(timeout=2.0)
        except queue.Empty:
            _stop_session(notebook_id)
            return {**empty, "engine": "timeout"}
        if kind == "error" or not value:
            _stop_session(notebook_id)
            return {**empty, "engine": "error"}
        try:
            response = json.loads(value)
            if isinstance(response, dict) and isinstance(response.get("completions"), list):
                return response
        except json.JSONDecodeError:
            pass
        _stop_session(notebook_id)
        return {**empty, "engine": "protocol"}
    except RuntimeError:
        return empty
    finally:
        lock.release()


def execute_python_with_stream(
    notebook_id: int,
    kernel: str,
    code: str,
    on_stream: Callable[[str, str], None] | None = None,
) -> dict[str, Any]:
    """Run one cell, streaming stdout/stderr chunks and annotating the result."""
    started_at = _timestamp()
    started = time.perf_counter()
    result = _execute_python_impl(notebook_id, kernel, code, on_stream=on_stream)
    result.setdefault("started_at", started_at)
    result["finished_at"] = _timestamp()
    result["duration_ms"] = round((time.perf_counter() - started) * 1000, 1)
    return result


def execute_python(notebook_id: int, kernel: str, code: str) -> dict[str, Any]:
    """Run one cell, annotating the result with timestamps and duration."""
    return execute_python_with_stream(notebook_id, kernel, code)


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


def restart_python(notebook_id: int) -> bool:
    """Restart a notebook's Python kernel (clears in-memory variables).

    Terminates the persistent runner; the next execution lazily spawns a fresh
    kernel. Returns ``True`` when a live session was stopped.
    """
    with _SESSION_LOCK:
        existed = notebook_id in _SESSIONS
    _stop_session(notebook_id)
    return existed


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


def _clean_sql_for_check(statement: str) -> str:
    """Strip comments and string literals for keyword-level checks."""
    cleaned = re.sub(r"--[^\n]*", " ", statement)
    cleaned = re.sub(r"/\*.*?\*/", " ", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"'(?:''|[^'])*'", "''", cleaned)
    return cleaned


def _has_sql_limit(statement: str) -> bool:
    """Detect an explicit LIMIT outside comments and string literals."""
    return bool(_SQL_LIMIT_RE.search(_clean_sql_for_check(statement)))


def _is_query_statement(statement: str) -> bool:
    """True for SELECT / WITH (CTE) queries — the only statements that
    support EXPLAIN preflight and the auto LIMIT guard in Impala / Hive.

    SHOW / DESCRIBE / USE / SET 等元数据语句两者都不支持（EXPLAIN 直接报错、
    LIMIT 非法），须原样执行。
    """
    cleaned = _clean_sql_for_check(statement)
    return bool(re.match(r"\s*(?:select|with)\b", cleaned, re.IGNORECASE))


def _prepare_sql(statement: str, unlimited_rows: bool) -> tuple[str, int | None]:
    """Return the SQL to run and the auto-applied LIMIT (if any)."""
    text = statement.strip().rstrip(";").rstrip()
    if (
        _is_query_statement(text)
        and not unlimited_rows
        and not _has_sql_limit(text)
    ):
        # 换行追加，避免原语句末尾的 -- 行注释把 LIMIT 吞掉。
        # 仅 SELECT / WITH 查询追加；SHOW / DESCRIBE 等语句不支持 LIMIT，原样执行。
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


def _extract_table_comment_from_ddl(ddl: str) -> str:
    """Extract the table-level COMMENT from a SHOW CREATE TABLE DDL.

    DDL shapes to handle（Impala / Hive 一致）::

        CREATE TABLE db.t (cols ... COMMENT '字段注释')
        PARTITIONED BY (part_col STRING COMMENT '分区注释')
        COMMENT '表注释'
        STORED AS ... LOCATION ...

    So naive `)\\s*COMMENT '...'` matching grabs the first **field / partition
    column** comment instead of the table one. Correct approach: locate the
    column list's closing parenthesis, then take the FIRST ``COMMENT '...'``
    clause that appears at parenthesis depth 0 in the remainder (partition
    columns live at depth 1 and are skipped; a table without a COMMENT yields
    "").
    """
    if not ddl:
        return ""
    match = re.search(
        r"CREATE\s+(?:EXTERNAL\s+)?TABLE\s+\S+\s*\(", ddl, re.IGNORECASE
    )
    if not match:
        return ""
    index = match.end() - 1  # positioned at the column-list "("
    depth = 0
    in_string = False
    end = -1
    while index < len(ddl):
        char = ddl[index]
        if in_string:
            if char == "'":
                if index + 1 < len(ddl) and ddl[index + 1] == "'":
                    index += 1  # escaped '' inside the string
                else:
                    in_string = False
        elif char == "'":
            in_string = True
        elif char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
            if depth == 0:
                end = index
                break
        index += 1
    if end < 0:
        return ""
    tail = ddl[end + 1 :]
    depth = 0
    in_string = False
    index = 0
    while index < len(tail):
        char = tail[index]
        if in_string:
            if char == "'":
                if index + 1 < len(tail) and tail[index + 1] == "'":
                    index += 1
                else:
                    in_string = False
        elif char == "'":
            in_string = True
        elif char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        elif (
            depth == 0
            and tail[index : index + 8].upper() == "COMMENT "
        ):
            comment_match = re.match(
                r"COMMENT\s+'((?:[^']|'')*)'", tail[index:], re.IGNORECASE
            )
            if comment_match:
                return comment_match.group(1).replace("''", "'").strip()
        index += 1
    return ""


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

        # 表级注释优先取 SHOW CREATE TABLE 的 DDL：`... ) COMMENT '<注释>' ...`。
        # DESCRIBE FORMATTED 的 comment 行布局在各引擎 / 版本间差异较大（Hive 在
        # Table Parameters、Impala 常缺失），SHOW CREATE TABLE 的 COMMENT 子句最稳定。
        # 注意必须定位列定义列表的收尾右括号（括号深度解析），否则 `DECIMAL(17,2)
        # COMMENT '...'` 这类**字段注释**会被误当作表说明。
        try:
            cursor.execute(f"SHOW CREATE TABLE {qualified}")
            ddl = "\n".join(
                str(_sql_value(cell))
                for row in cursor.fetchall()
                for cell in row
                if cell is not None
            )
            ddl_comment = _extract_table_comment_from_ddl(ddl)
            if ddl_comment:
                description = ddl_comment
        except Exception:
            pass  # SHOW CREATE TABLE 不可用时保留 DESCRIBE FORMATTED 的结果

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
            # Impala / Hive raise on non-partitioned tables ("Table is not
            # partitioned" / "is not a partitioned table"). That is a valid
            # answer — report a non-partitioned table instead of failing the
            # whole dictionary fetch (DESCRIBE results must not be discarded).
            if re.search(r"not (?:a )?partitioned", str(exc), re.IGNORECASE):
                return {
                    "ok": True,
                    "isPartition": False,
                    "partitionCount": 0,
                    "latestPartition": "",
                    "earliestPartition": "",
                    "partitions": [],
                    "partitionColumns": [],
                    "countError": "",
                }
            return {"ok": False, "error": f"SHOW PARTITIONS {qualified} 失败：{exc}"}

        # Preserve engine order; keep raw spec for display. Impala appends a
        # summary row ("Total" + summed # Rows / # Files / Size) that must not
        # be treated as a partition — storing it also poisons partition-column
        # detection, which made every 数据量 disappear (GROUP BY skipped).
        column_names = [str(c[0]).lower() for c in (cursor.description or [])]
        rows_col_index = next(
            (i for i, name in enumerate(column_names) if "rows" in name), None
        )

        specs: list[str] = []
        engine_counts: dict[str, int | None] = {}
        for row in raw_rows:
            if not row:
                continue
            value = _sql_value(row[0])
            spec = str(value).strip() if value is not None else ""
            if not spec or spec.lower().startswith("total"):
                continue
            if spec in specs:
                continue
            specs.append(spec)
            count: int | None = None
            if rows_col_index is not None:
                try:
                    count = int(_sql_value(row[rows_col_index]))
                    if count < 0:
                        # Impala reports -1 when partition stats are missing.
                        count = None
                except (TypeError, ValueError):
                    count = None
            engine_counts[spec] = count

        # 单分区表按「非分区表」归一：单分区不具备分区语义（常见于占位分区列，
        # 数据只落在一个分区），与 0 分区的空分区表一致处理——详情页不展示分区
        # 信息页签与「刷新分区」，列表「分区」列显示「—」。
        if len(specs) <= 1:
            return {
                "ok": True,
                "isPartition": False,
                "partitionCount": 0,
                "latestPartition": "",
                "earliestPartition": "",
                "partitions": [],
                "partitionColumns": [],
                "countError": "",
            }

        parsed = [_parse_partition_spec(spec) for spec in specs]
        # Partition columns = keys common to every spec, in first-spec order.
        partition_columns: list[str] = []
        if parsed and all(parsed):
            first_keys = list(parsed[0].keys())
            for key in first_keys:
                if all(key in item for item in parsed):
                    partition_columns.append(key)
            partition_columns = [c for c in partition_columns if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", c)]

        # Row counts: prefer the engine's "# Rows" column (from partition
        # stats); fall back to one GROUP BY over the partition columns for
        # partitions the engine could not report.
        group_counts: dict[tuple[str, ...], int] = {}
        count_error = ""
        pending_specs = [spec for spec in specs if engine_counts.get(spec) is None]
        if pending_specs and partition_columns and partition_columns != ["__partition__"]:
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
                        group_counts[values] = int(row[-1])
                    except (TypeError, ValueError):
                        group_counts[values] = 0
            except Exception as exc:
                count_error = f"分区数据量统计失败：{exc}"

        partitions: list[dict[str, Any]] = []
        for spec, item in zip(specs, parsed):
            row_count: int | None = engine_counts.get(spec)
            if row_count is None and partition_columns:
                key = tuple(
                    "" if item.get(col) is None else str(item.get(col, "")) for col in partition_columns
                )
                row_count = group_counts.get(key)
            partitions.append(
                {
                    "name": spec,
                    "rowCount": row_count,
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

        # EXPLAIN 预检仅对 SELECT / WITH 查询有意义：SHOW / DESCRIBE / USE 等
        # 元数据语句无法 EXPLAIN（Impala 直接报错），跳过预检并原样执行。
        run_preflight = explain and _is_query_statement(prepared)
        if run_preflight:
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
            "explain_ok": bool(run_preflight),
            "explain_skipped": bool(explain and not run_preflight),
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
