# WaveCraft Backend (`v0.1b`)

## Run FastAPI Server
```powershell
$env:PYTHONUTF8 = "1"
cd backend
..\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

## Run Windows-Safe RQ `cpu` Worker
```powershell
$env:PYTHONUTF8 = "1"
cd backend
..\.venv\Scripts\python.exe -m app.workers.cpu_worker
```
