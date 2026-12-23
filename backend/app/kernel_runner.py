"""Persistent Python kernel for analysis notebook cells.

The runner reads one JSON request per line from stdin, executes the code in a
shared globals namespace (so variables survive across cells), and writes one
JSON response per line to the *real* stdout. User ``print`` output and errors
are captured separately, keeping the line-delimited protocol clean.

Protocol request:  {"code": "<python source>"}  or
                   {"action": "complete", "code": "<python source>", "cursor": int}
Protocol response (execute): {"ok": bool, "execution_count": int, "outputs": [...]}
Protocol response (complete): {"completions": [...], "start": int, "end": int, "engine": str}
Protocol stream frame (sent while executing):
  {"action": "stream", "name": "stdout"|"stderr", "text": str}
Each output is one of:
  {"output_type": "stream", "name": "stdout"|"stderr", "text": str}
  {"output_type": "execute_result", "text": str}   # last-expression echo
  {"output_type": "error", "ename", "evalue", "traceback"}
"""

from __future__ import annotations

import ast
import builtins
import contextlib
import functools
import inspect
import io
import json
import keyword
import re
import signal
import sys
import threading
import traceback
import warnings
from types import GeneratorType
from typing import Any

GLOBALS: dict[str, Any] = {"__name__": "__analysis__"}
_execution_count = 0
_executing = False
_COMPLETER: Any = None
_COMPLETER_INITIALIZED = False
_COMPLETER_LOCK = threading.Lock()
_MAX_COMPLETIONS = 120
_ATTR_CHAIN_RE = re.compile(r"([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\.([A-Za-z_]\w*)$")
_WORD_RE = re.compile(r"([A-Za-z_]\w*)$")


def _interrupt_handler(signum: int, frame: Any) -> None:
    """SIGINT while a cell runs becomes KeyboardInterrupt; ignored when idle."""
    if _executing:
        raise KeyboardInterrupt()


if hasattr(signal, "SIGINT"):
    signal.signal(signal.SIGINT, _interrupt_handler)

def _error_payload(exc: BaseException) -> dict[str, str]:
    return {
        "ename": type(exc).__name__,
        "evalue": str(exc),
        "traceback": "".join(
            traceback.format_exception(type(exc), exc, exc.__traceback__)
        ),
    }


def _clean_traceback(text: str) -> str:
    """Hide runner internals so the cell shows only the user's frames."""
    lines = [line for line in text.splitlines() if "kernel_runner.py" not in line]
    return "\n".join(lines).strip()


class _StreamWriter(io.TextIOBase):
    """Capture a stream while emitting real-time NDJSON frames to the parent.

    User ``print`` / ``tqdm`` writes usually flush on every carriage-return
    update, so emitting on ``write`` gives Jupyter-like live progress bars
    instead of a single blob delivered only after the cell finishes.
    """

    def __init__(self, name: str) -> None:
        super().__init__()
        self.name = name
        self._lock = threading.Lock()
        self._chunks: list[str] = []

    def writable(self) -> bool:
        return True

    def write(self, s: str) -> int:
        if not s:
            return 0
        with self._lock:
            self._chunks.append(s)
            sys.__stdout__.write(
                json.dumps(
                    {"action": "stream", "name": self.name, "text": s},
                    ensure_ascii=False,
                )
                + "\n"
            )
            sys.__stdout__.flush()
        return len(s)

    def flush(self) -> None:
        with self._lock:
            sys.__stdout__.flush()

    def getvalue(self) -> str:
        with self._lock:
            return "".join(self._chunks)

    def isatty(self) -> bool:
        return False

    @property
    def encoding(self) -> str:
        return "utf-8"


def _ensure_tqdm_visible() -> None:
    """Keep tqdm bars enabled when the kernel's stderr is redirected (not a TTY)."""
    try:
        import tqdm.auto as _auto
    except ImportError:
        return
    target = _auto.tqdm
    if getattr(target, "_deepnote_patched", False):
        return
    original = target.__init__

    @functools.wraps(original)
    def patched(self: Any, *args: Any, **kwargs: Any) -> Any:
        if kwargs.get("disable", None) is None:
            kwargs["disable"] = False
        return original(self, *args, **kwargs)

    target.__init__ = patched
    setattr(target, "_deepnote_patched", True)


def _ensure_rich_progress() -> None:
    """Let rich.Progress render live ANSI frames into the notebook stream.

    The kernel's stdout is a pipe (``TERM=dumb`` on Windows), so rich normally
    falls back to a single final bar at the end. Treating ``_StreamWriter`` as
    an interactive terminal makes rich's ``Live`` emit ANSI refresh frames on
    every update; ``normalizeStreamText`` on the frontend interprets them.
    """
    try:
        from rich.console import Console
    except ImportError:
        return
    if getattr(Console, "_deepnote_patched", False):
        return
    orig_is_terminal = Console.is_terminal
    orig_is_dumb = Console.is_dumb_terminal

    @property
    def is_terminal(self: Any) -> bool:
        if isinstance(getattr(self, "file", None), _StreamWriter):
            return True
        return bool(orig_is_terminal.fget(self))

    @property
    def is_dumb_terminal(self: Any) -> bool:
        if isinstance(getattr(self, "file", None), _StreamWriter):
            return False
        return bool(orig_is_dumb.fget(self))

    Console.is_terminal = is_terminal  # type: ignore[assignment]
    Console.is_dumb_terminal = is_dumb_terminal  # type: ignore[assignment]
    setattr(Console, "_deepnote_patched", True)


def handle(request: dict[str, Any]) -> dict[str, Any]:
    global _execution_count, _executing
    code = request.get("code", "")
    stdout_buf, stderr_buf = _StreamWriter("stdout"), _StreamWriter("stderr")
    outputs: list[dict[str, Any]] = []
    error: dict[str, str] | None = None
    _execution_count += 1
    count = _execution_count
    _executing = True

    try:
        tree = ast.parse(code)
        last = tree.body[-1] if tree.body else None
        if isinstance(last, ast.Expr):
            # Mirror a Jupyter prompt: exec everything but the last expression,
            # then eval it and echo a non-None result.
            exec_node = ast.Module(body=tree.body[:-1], type_ignores=[])
            eval_node = ast.Expression(body=last.value)
        else:
            exec_node = tree
            eval_node = None
        with contextlib.redirect_stdout(stdout_buf), contextlib.redirect_stderr(
            stderr_buf
        ):
            exec(compile(exec_node, "<cell>", "exec"), GLOBALS)
            if eval_node is not None:
                value = eval(compile(eval_node, "<cell>", "eval"), GLOBALS)
                if value is not None:
                    stdout_buf.write(repr(value) + "\n")
    except BaseException as exc:  # report every user-side failure as a cell error
        error = _error_payload(exc)
        error["traceback"] = _clean_traceback(error["traceback"])
    finally:
        _executing = False

    stdout = stdout_buf.getvalue()
    stderr = stderr_buf.getvalue()
    if stdout:
        outputs.append(
            {"output_type": "stream", "name": "stdout", "text": stdout}
        )
    if stderr:
        outputs.append(
            {"output_type": "stream", "name": "stderr", "text": stderr}
        )
    if error:
        outputs.append({"output_type": "error", **error})
    return {"ok": error is None, "execution_count": count, "outputs": outputs}


# --------------------------------------------------------------------------- #
# Jupyter-style code completion (IPython Completer + runtime introspection)
# --------------------------------------------------------------------------- #
def _map_kind(raw: str) -> str:
    kind = (raw or "").lower()
    if "module" in kind:
        return "module"
    if any(k in kind for k in ("function", "method", "callable")):
        return "function"
    if "class" in kind or "type" in kind:
        return "class"
    if "keyword" in kind:
        return "keyword"
    if "file" in kind:
        return "file"
    if "dir" in kind:
        return "folder"
    if "param" in kind or "argument" in kind:
        return "variable"
    return "property"


def _short_detail(text: str, limit: int = 180) -> str:
    detail = " ".join((text or "").split())
    if len(detail) > limit:
        detail = detail[: limit - 1] + "…"
    return detail


def _get_ip_completer() -> Any:
    """Lazily create IPython's completer bound to the live cell namespace."""
    global _COMPLETER, _COMPLETER_INITIALIZED
    if _COMPLETER_INITIALIZED:
        return _COMPLETER
    with _COMPLETER_LOCK:
        if _COMPLETER_INITIALIZED:
            return _COMPLETER
        _COMPLETER_INITIALIZED = True
        try:
            from IPython.core.completer import IPCompleter, ProvisionalCompleterWarning
            from IPython.core.interactiveshell import InteractiveShell

            warnings.simplefilter("ignore", ProvisionalCompleterWarning)
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(
                io.StringIO()
            ):
                shell = InteractiveShell.instance(user_ns=GLOBALS)
                shell.user_ns = GLOBALS
                _COMPLETER = IPCompleter(
                    shell=shell,
                    namespace=GLOBALS,
                    global_namespace=GLOBALS,
                    use_jedi=True,
                    # 内核使用 ast.parse 执行，不支持 IPython 魔法命令；关闭无关 matcher 提速。
                    disable_matchers=[
                        "magic_matcher",
                        "magic_config_matcher",
                        "magic_color_matcher",
                        "latex_name_matcher",
                        "fwd_unicode_matcher",
                        "unicode_name_matcher",
                        "file_matcher",
                    ],
                )
        except BaseException:
            _COMPLETER = None
        return _COMPLETER


def _runtime_attr_completions(code: str, cursor: int) -> dict[str, Any] | None:
    """Fast path for ``obj.prefix`` using live runtime ``dir(obj)`` (~1-5 ms).

    Only plain identifier / attribute chains without leading underscores are
    evaluated, avoiding calls or property side effects beyond normal attribute
    access. IPython/Jedi handles all other contexts.
    """
    line = code[:cursor].rsplit("\n", 1)[-1]
    match = _ATTR_CHAIN_RE.search(line)
    if not match:
        return None
    expr, prefix = match.group(1), match.group(2)
    parts = expr.split(".")
    if any(part.startswith("_") for part in parts):
        return None
    if parts[0] in GLOBALS:
        obj = GLOBALS[parts[0]]
    elif hasattr(builtins, parts[0]):
        obj = getattr(builtins, parts[0])
    else:
        return None
    try:
        for part in parts[1:]:
            obj = getattr(obj, part)
    except BaseException:
        return None
    try:
        names = [
            name
            for name in dir(obj)
            if name.startswith(prefix)
            and (prefix.startswith("_") or not name.startswith("_"))
        ]
    except BaseException:
        return None
    if not names:
        return None
    start = cursor - len(prefix)
    completions: list[dict[str, Any]] = []
    for index, name in enumerate(names[:_MAX_COMPLETIONS]):
        kind, detail = "property", ""
        try:
            attr = inspect.getattr_static(obj, name)
            if isinstance(attr, type):
                kind, detail = "class", "class"
            elif callable(attr):
                kind, detail = "function", _short_detail(
                    f"{type(attr).__name__}{inspect.signature(attr)}"
                )
            else:
                detail = type(attr).__name__
        except BaseException:
            pass
        completions.append(
            {
                "label": name,
                "kind": kind,
                "detail": detail,
                "sortText": f"{index:04d}",
            }
        )
    return {
        "completions": completions,
        "start": start,
        "end": cursor,
        "engine": "runtime",
    }


def _ipython_completions(completer: Any, code: str, cursor: int) -> dict[str, Any] | None:
    with contextlib.redirect_stderr(io.StringIO()):
        raw = completer.completions(code, cursor)
    entries: list[tuple[int, int, str, str, str]] = []
    if isinstance(raw, tuple):
        # IPython <= 8: (cursor_start, generator of (text, ...))
        start, generator = raw
        for item in generator:
            text = str(item[0]) if isinstance(item, tuple) else str(getattr(item, "text", ""))
            entries.append((int(start), cursor, text, "", ""))
    elif isinstance(raw, GeneratorType):
        # IPython 9: generator of Completion(start, end, text, type, signature)
        for item in raw:
            entries.append(
                (
                    int(getattr(item, "start", cursor)),
                    int(getattr(item, "end", cursor)),
                    str(getattr(item, "text", "")),
                    str(getattr(item, "type", "")),
                    str(getattr(item, "signature", "")),
                )
            )
    else:
        return None
    completions = []
    for index, (start, end, text, kind, signature) in enumerate(
        entries[:_MAX_COMPLETIONS]
    ):
        if not text:
            continue
        detail = _short_detail(signature)
        if not detail and kind and kind != "<unknown>":
            detail = kind
        completions.append(
            {
                "label": text,
                "kind": _map_kind(kind or text),
                "detail": detail,
                "sortText": f"{index:04d}",
            }
        )
    return {
        "completions": completions,
        "start": min(start, cursor) if entries else cursor,
        "end": cursor,
        "engine": "ipython",
    }


def _builtin_completions(code: str, cursor: int) -> dict[str, Any]:
    """Fallback when the selected interpreter has no IPython installed."""
    line = code[:cursor].rsplit("\n", 1)[-1]
    match = _WORD_RE.search(line)
    prefix = match.group(1) if match else ""
    start = cursor - len(prefix)
    candidates: dict[str, tuple[str, str]] = {}
    for word in keyword.kwlist:
        candidates[word] = ("keyword", "")
    for name in dir(builtins):
        if not name.startswith("_"):
            candidates[name] = ("function" if callable(getattr(builtins, name, None)) else "property", "")
    for name in GLOBALS:
        if not name.startswith("_"):
            obj = GLOBALS[name]
            kind = (
                "class"
                if isinstance(obj, type)
                else "function"
                if callable(obj)
                else "property"
            )
            candidates[name] = (kind, type(obj).__name__)
    completions = []
    for index, (name, (kind, detail)) in enumerate(
        (item for item in candidates.items() if item[0].startswith(prefix))
    ):
        if index >= _MAX_COMPLETIONS:
            break
        completions.append(
            {"label": name, "kind": kind, "detail": detail, "sortText": f"{index:04d}"}
        )
    return {
        "completions": completions,
        "start": start,
        "end": cursor,
        "engine": "builtin",
    }


def complete(request: dict[str, Any]) -> dict[str, Any]:
    code = str(request.get("code") or "")
    cursor = max(0, min(int(request.get("cursor", 0)), len(code)))
    try:
        result = _runtime_attr_completions(code, cursor)
        if result is not None:
            return result
        completer = _get_ip_completer()
        if completer is not None:
            result = _ipython_completions(completer, code, cursor)
            if result is not None:
                return result
        return _builtin_completions(code, cursor)
    except BaseException:
        return {"completions": [], "start": cursor, "end": cursor, "engine": "error"}


def main() -> None:
    _ensure_tqdm_visible()
    _ensure_rich_progress()
    # 后台预热 Jedi/IPython 补全引擎，避免首次触发补全时卡顿约 1 秒。
    threading.Thread(target=_get_ip_completer, daemon=True).start()
    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        try:
            request = json.loads(raw)
            if isinstance(request, dict) and request.get("action") == "complete":
                response = complete(request)
            else:
                response = handle(request)
        except BaseException as exc:  # keep the protocol alive on malformed input
            response = {
                "ok": False,
                "execution_count": 0,
                "outputs": [{"output_type": "error", **_error_payload(exc)}],
            }
        sys.__stdout__.write(
            json.dumps(response, ensure_ascii=False, default=str) + "\n"
        )
        sys.__stdout__.flush()


if __name__ == "__main__":
    main()
