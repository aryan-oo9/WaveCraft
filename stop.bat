@echo off
setlocal
pushd "%~dp0"

echo [WaveCraft] Closing WaveCraft terminal windows...
taskkill /FI "WINDOWTITLE eq WaveCraft - *" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq Administrator: WaveCraft - *" /T /F >nul 2>&1

echo [WaveCraft] Stopping Docker Compose containers (preserving volumes)...
docker compose down

echo [WaveCraft] Stopped cleanly.
popd
endlocal
