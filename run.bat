@echo off
setlocal EnableExtensions
title Whiteboard Web App
cd /d "%~dp0"

echo ===================================================
echo               Whiteboard Web App
echo ===================================================
echo.

REM ---------------------------------------------------------------------------
REM 1. Check if application is ALREADY running on port 8000.
REM    If running, stop it immediately.
REM ---------------------------------------------------------------------------
netstat -ano 2>nul | findstr /R /C:":8000 .*LISTENING" >nul 2>&1
if %ERRORLEVEL% equ 0 (
    echo [STATUS] Whiteboard is currently RUNNING on http://127.0.0.1:8000.
    echo [ACTION] Stopping Whiteboard application...
    echo.
    for /f "tokens=5" %%P in ('netstat -ano 2^>nul ^| findstr /R /C:":8000 .*LISTENING"') do (
        taskkill /F /T /PID %%P >nul 2>&1
    )
    echo ---------------------------------------------------
    echo  Whiteboard application has been STOPPED.
    echo ---------------------------------------------------
    echo.
    echo Press any key to close this window...
    pause >nul
    exit /b 0
)

REM ---------------------------------------------------------------------------
REM 2. Locate a Python interpreter whose sqlite3 DLL is allowed by Windows
REM    (Check official signed Python installs first; MSYS2 / uv standalone
REM    builds may have _sqlite3.pyd blocked by Windows Application Control.)
REM ---------------------------------------------------------------------------
set "PYTHON_EXE="
for %%P in (
    "C:\Python314\python.exe"
    "C:\Python313\python.exe"
    "C:\Python312\python.exe"
    "C:\Python311\python.exe"
) do (
    if not defined PYTHON_EXE if exist %%P call :try_python %%P
)
if not defined PYTHON_EXE (
    for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*" "%ProgramFiles%\Python3*") do (
        if not defined PYTHON_EXE if exist "%%~D\python.exe" call :try_python "%%~D\python.exe"
    )
)
if not defined PYTHON_EXE (
    for /f "delims=" %%I in ('py -3 -c "import sys, sqlite3; print(sys.executable)" 2^>nul') do (
        if not defined PYTHON_EXE call :try_python "%%I"
    )
)
if not defined PYTHON_EXE (
    call :try_python "python"
)

REM ---------------------------------------------------------------------------
REM 3. Start Whiteboard server
REM ---------------------------------------------------------------------------
echo [STATUS] Whiteboard is NOT running.
echo [ACTION] Starting Whiteboard server...
echo.

where uv >nul 2>&1
if %ERRORLEVEL% equ 0 (
    if defined PYTHON_EXE (
        echo [1/2] Launching Whiteboard server with uv using "%PYTHON_EXE%"...
        echo ---------------------------------------------------
        echo  Server running at: http://127.0.0.1:8000
        echo  Run this batch file again to STOP the server.
        echo ---------------------------------------------------
        echo.
        start "" http://127.0.0.1:8000
        uv run --python "%PYTHON_EXE%" --with-requirements requirements.txt python -m uvicorn app:app --host 0.0.0.0 --port 8000
        goto :done
    )
    echo [1/2] Launching Whiteboard server with uv...
    echo ---------------------------------------------------
    echo  Server running at: http://127.0.0.1:8000
    echo  Run this batch file again to STOP the server.
    echo ---------------------------------------------------
    echo.
    start "" http://127.0.0.1:8000
    uv run --with-requirements requirements.txt python -m uvicorn app:app --host 0.0.0.0 --port 8000
    goto :done
)

if not defined PYTHON_EXE (
    echo [ERROR] No working Python with sqlite3 support was found!
    echo Please install Python 3.11+ from https://www.python.org/
    echo and ensure "Add Python to PATH" is checked during setup.
    echo.
    pause
    exit /b 1
)

echo [1/3] Checking dependencies...
"%PYTHON_EXE%" -c "import fastapi, uvicorn, jinja2" >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo Installing required packages from requirements.txt...
    "%PYTHON_EXE%" -m pip install -r requirements.txt
)

echo [2/3] Opening browser at http://127.0.0.1:8000...
start "" http://127.0.0.1:8000

echo [3/3] Starting Whiteboard server...
echo ---------------------------------------------------
echo  Server running at: http://127.0.0.1:8000
echo  Run this batch file again to STOP the server.
echo ---------------------------------------------------
echo.

"%PYTHON_EXE%" -m uvicorn app:app --host 0.0.0.0 --port 8000

:done
if %ERRORLEVEL% neq 0 (
    echo.
    echo [INFO] Server stopped or exited with error.
    pause
)
exit /b 0

:try_python
"%~1" -c "import sqlite3" >nul 2>&1
if %ERRORLEVEL% equ 0 set "PYTHON_EXE=%~1"
exit /b 0
