#!/usr/bin/env bash
# Deepnote one-click launcher (macOS / Linux).
# Usage:  ./start.sh            # normal start (reuses web/out if present)
#         REBUILD=1 ./start.sh  # force frontend rebuild
#         PORT=9000 ./start.sh  # custom port
set -euo pipefail
cd "$(dirname "$0")"

PORT="${PORT:-8000}"
PYTHON_BIN="${PYTHON_BIN:-}"

# 1. Locate Python 3.
if [ -z "$PYTHON_BIN" ]; then
  for candidate in python3 python; do
    if command -v "$candidate" >/dev/null 2>&1; then
      PYTHON_BIN="$candidate"
      break
    fi
  done
fi
if [ -z "$PYTHON_BIN" ]; then
  echo "[ERROR] Python 3 not found. Install it from https://www.python.org/downloads/ and retry."
  exit 1
fi
echo "[1/4] Python: $("$PYTHON_BIN" --version 2>&1)"

# 2. Prepare backend virtualenv + dependencies.
if [ ! -x "backend/.venv/bin/python" ]; then
  echo "[2/4] Creating virtualenv (backend/.venv) ..."
  "$PYTHON_BIN" -m venv backend/.venv
fi
echo "[2/4] Installing backend dependencies ..."
backend/.venv/bin/pip install --quiet --disable-pip-version-check -r backend/requirements.txt

# 3. Frontend build (skipped when web/out already exists unless REBUILD=1).
if [ ! -f "web/out/index.html" ] || [ "${REBUILD:-0}" = "1" ]; then
  if ! command -v npm >/dev/null 2>&1; then
    echo "[ERROR] npm not found. Install Node.js (https://nodejs.org) and retry."
    exit 1
  fi
  echo "[3/4] Building frontend (npm install + build) ..."
  (
    cd web
    rm -rf .next out
    npm install --no-audit --no-fund
    npm run build
  )
else
  echo "[3/4] Reusing existing web/out (set REBUILD=1 to rebuild)."
fi

# 4. Start the single-port service, then open the browser once it is ready.
echo "[4/4] Starting service on http://localhost:$PORT ..."
(
  for _ in $(seq 1 60); do
    if backend/.venv/bin/python -c "
import sys, urllib.request, urllib.error
try:
    urllib.request.urlopen('http://127.0.0.1:$PORT/', timeout=2)
except urllib.error.HTTPError:
    sys.exit(0)  # server responded (any HTTP status counts)
except Exception:
    sys.exit(1)
" 2>/dev/null; then
      open "http://localhost:$PORT" 2>/dev/null \
        || xdg-open "http://localhost:$PORT" 2>/dev/null \
        || echo "Open http://localhost:$PORT in your browser."
      exit 0
    fi
    sleep 1
  done
  echo "(Browser not auto-opened; visit http://localhost:$PORT)"
) &

trap 'echo; echo "Server stopped."; exit 0' INT TERM
echo "Serving on http://localhost:$PORT  (press Ctrl+C to stop)"
HOST="0.0.0.0" PORT="$PORT" exec backend/.venv/bin/python backend/run.py
