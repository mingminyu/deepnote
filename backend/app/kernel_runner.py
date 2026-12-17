"""Persistent Python kernel for analysis notebook cells.

The runner reads one JSON request per line from stdin, executes the code in a
shared globals namespace (so variables survive across cells), and writes one
JSON response per line to the *real* stdout. User ``print`` output and errors
are captured separately, keeping the line-delimited protocol clean.

Protocol request:  {"code": "<python source>"}
Protocol response: {"ok": bool, "execution_count": int, "outputs": [...]}
Each output is one of:
  {"output_type": "stream", "name": "stdout"|"stderr", "text": str}
  {"output_type": "execute_result", "text": str}   # last-expression echo
  {"output_type": "error", "ename", "evalue", "traceback"}
"""

from __future__ import annotations

import ast
import contextlib
import io
import json
import signal
import sys
import traceback
from typing import Any

GLOBALS: dict[str, Any] = {"__name__": "__analysis__"}
_execution_count = 0
_executing = False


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


def handle(request: dict[str, Any]) -> dict[str, Any]:
    global _execution_count, _executing
    code = request.get("code", "")
    stdout_buf, stderr_buf = io.StringIO(), io.StringIO()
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


def main() -> None:
    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        try:
            response = handle(json.loads(raw))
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
