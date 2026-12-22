# WaveCraft (Local-First Song-Adaptive AI Remix Studio)

## One-Click Launchers (Windows)

- **Start full stack** (Docker Compose + Alembic migrations + API + CPU Worker + GPU Worker + Frontend, then opens `http://localhost:5173`):
  ```powershell
  .\start.bat
  ```
- **Stop full stack** (closes only the 4 `"WaveCraft - *"` terminal windows and runs `docker compose down`, keeping DB/Redis volumes intact):
  ```powershell
  .\stop.bat
  ```

## Manual Local Development (`v0.2d` Stack)

1. **Infrastructure (`pgvector` + `redis`):**
   ```powershell
   docker compose up -d --wait
   ```

2. **RQ `cpu` Worker:**
   ```powershell
   $env:PYTHONUTF8 = "1"
   cd backend
   ..\.venv\Scripts\python.exe -m app.workers.cpu_worker
   ```

3. **RQ `gpu` Worker (Demucs 4.1.0, 1 job at a time):**
   ```powershell
   $env:PYTHONUTF8 = "1"
   cd backend
   ..\.venv\Scripts\python.exe -m app.workers.gpu_worker
   ```

4. **FastAPI Server:**
   ```powershell
   $env:PYTHONUTF8 = "1"
   cd backend
   ..\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
   ```

5. **Frontend (Vite + React 19 + WaveSurfer.js):**
   ```powershell
   cd frontend
   npm run dev
   ```
   Open `http://localhost:5173`.
