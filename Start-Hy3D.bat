@echo off
setlocal
cd /d "%~dp0"
set "PYTHON_CMD="
py -3 -c "import sys; sys.exit(sys.version_info < (3,9))" >nul 2>nul
if not errorlevel 1 set "PYTHON_CMD=py -3"
if not defined PYTHON_CMD (
    python -c "import sys; sys.exit(sys.version_info < (3,9))" >nul 2>nul
    if not errorlevel 1 set "PYTHON_CMD=python"
)
if not defined PYTHON_CMD (
    echo Python 3.9 or newer is required.
    start "" "https://www.python.org/downloads/windows/"
    pause
    exit /b 1
)
if not exist ".venv\Scripts\python.exe" %PYTHON_CMD% -m venv ".venv"
if exist ".venv\Scripts\python.exe" goto local_env
echo Could not create a local Python environment.
pause
exit /b 1

:local_env
".venv\Scripts\python.exe" -c "import qcloud_cos" >nul 2>nul
if errorlevel 1 (
    echo Installing Tencent COS support for local multiview...
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 echo COS setup failed. Single-image and URL modes are still available.
)
".venv\Scripts\python.exe" serve.py %*
if errorlevel 1 pause
