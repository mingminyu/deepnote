@echo off
rem Deepnote one-click launcher (Windows).
rem Usage:  double-click this file, or run from cmd:  start.bat
rem         set REBUILD=1 to force frontend rebuild, PORT=9000 for custom port.
setlocal
cd /d "%~dp0"
chcp 65001 >nul

if "%PORT%"=="" set PORT=8000

rem 1. Locate Python.
set "PYTHON_BIN="
where python >nul 2>nul && set "PYTHON_BIN=python"
if "%PYTHON_BIN%"=="" (
  echo [ERROR] Python 3 not found. Install it from https://www.python.org/downloads/ and retry.
  pause
  exit /b 1
)
for /f "tokens=*" %%v in ('python --version 2^>^&1') do echo [1/4] %%v

rem 2. Prepare backend virtualenv + dependencies.
if not exist "backend\.venv\Scripts\python.exe" (
  echo [2/4] Creating virtualenv ^(backend\.venv^) ...
  python -m venv backend\.venv
)
echo [2/4] Installing backend dependencies ...
call backend\.venv\Scripts\python.exe -m pip install --quiet --disable-pip-version-check -r backend\requirements.txt
if errorlevel 1 (
  echo [ERROR] Backend dependency installation failed.
  pause
  exit /b 1
)

rem 3. Frontend build (skipped when web\out already exists unless REBUILD=1).
if "%REBUILD%"=="1" goto build
if exist "web\out\index.html" goto skipbuild

:build
where npm >nul 2>nul || (
  echo [ERROR] npm not found. Install Node.js from https://nodejs.org and retry.
  pause
  exit /b 1
)
echo [3/4] Building frontend ^(npm install + build^) ...
if exist web\.next rmdir /s /q web\.next
if exist web\out rmdir /s /q web\out
pushd web
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo [ERROR] npm install failed.
  popd
  pause
  exit /b 1
)
call npm run build
if errorlevel 1 (
  echo [ERROR] Frontend build failed.
  popd
  pause
  exit /b 1
)
popd
goto afterbuild

:skipbuild
echo [3/4] Reusing existing web\out ^(set REBUILD=1 to rebuild^).

:afterbuild
rem 4. Start the service in a separate window, wait until ready, open browser.
echo [4/4] Starting service on http://localhost:%PORT% ...
start "Deepnote Server" /MIN cmd /c "backend\.venv\Scripts\python.exe backend\run.py"

set /a tries=0
:waitloop
timeout /t 2 /nobreak >nul
where curl >nul 2>nul
if not errorlevel 1 (
  curl -s -o nul -m 3 "http://127.0.0.1:%PORT%/" && goto ready
  goto nexttry
)
rem Fallback when curl.exe is unavailable: fixed grace period.
backend\.venv\Scripts\python.exe -c "import time; time.sleep(1)" >nul 2>nul

:nexttry
set /a tries+=1
if %tries% lss 30 goto waitloop
echo (Server did not respond in time; check the "Deepnote Server" window.)
goto done

:ready
start "" "http://localhost:%PORT%"
echo.
echo Deepnote is running at http://localhost:%PORT%
echo Close the minimized "Deepnote Server" window to stop the service.

:done
echo.
pause
endlocal
