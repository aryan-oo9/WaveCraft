# WaveCraft (Local-First Song-Adaptive AI Remix Studio)

## Local Development (`v0.1c` Wireframe Stack)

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

3. **FastAPI Server:**
   ```powershell
   $env:PYTHONUTF8 = "1"
   cd backend
   ..\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
   ```

4. **Frontend (Vite + React 19 + WaveSurfer.js):**
   ```powershell
   cd frontend
   npm run dev
   ```
   Open `http://localhost:5173`.
