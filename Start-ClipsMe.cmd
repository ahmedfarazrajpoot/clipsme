@echo off
setlocal
cd /d "%~dp0extractor-server"
for %%T in (node ffmpeg ffprobe) do (
    where %%T >nul 2>nul
    if errorlevel 1 echo Warning: %%T is missing from PATH. Some clipping features may be unavailable.
)
if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv
    if errorlevel 1 goto failed
)
".venv\Scripts\python.exe" -c "import yt_dlp, yt_dlp_ejs" 2>nul
if errorlevel 1 (
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 goto failed
)
".venv\Scripts\python.exe" local_app.py --open
if not errorlevel 1 exit /b
:failed
echo Could not start ClipsMe. If it is already running, open http://127.0.0.1:8787/
pause
exit /b 1
