@echo off
setlocal
pushd "%~dp0"

echo [WaveCraft] Starting Docker Compose (pgvector + redis)...
docker compose up -d --wait
if errorlevel 1 (
    echo [WaveCraft] ERROR: Docker Compose failed. Make sure Docker Desktop is running.
    popd
    pause
    exit /b 1
)

echo [WaveCraft] Running Alembic database migrations...
set "PYTHONUTF8=1"
pushd backend
..\.venv\Scripts\python.exe -m alembic upgrade head
if errorlevel 1 (
    echo [WaveCraft] ERROR: Alembic migration failed.
    popd
    popd
    pause
    exit /b 1
)
popd

echo [WaveCraft] Launching WaveCraft terminals...
start "WaveCraft - API" /D "%~dp0backend" cmd /k "title WaveCraft - API && set PYTHONUTF8=1 && ..\.venv\Scripts\uvicorn.exe app.main:app --reload --reload-dir app --port 8000"
start "WaveCraft - CPU Worker" /D "%~dp0backend" cmd /k "title WaveCraft - CPU Worker && set PYTHONUTF8=1 && ..\.venv\Scripts\python.exe -m app.workers.cpu_worker"
start "WaveCraft - GPU Worker" /D "%~dp0backend" cmd /k "title WaveCraft - GPU Worker && set PYTHONUTF8=1 && ..\.venv\Scripts\python.exe -m app.workers.gpu_worker"
start "WaveCraft - Frontend" /D "%~dp0frontend" cmd /k "title WaveCraft - Frontend && npm run dev"

timeout /t 2 /nobreak >nul
start "" "http://localhost:5173"

echo [WaveCraft] All services launched. Use stop.bat to shut everything down cleanly.
popd
endlocal
