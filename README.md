# SIET DocStudio

A template-aware document editor for SIET Nilokheri academic documents.

## Structure

- `backend/`: FastAPI, managed with uv; document generation will live here.
- `frontend/`: Next.js + TypeScript + Tailwind; editing workspace will live here.

## Start development

Terminal 1:

```bash
cd backend
uv run fastapi dev app/main.py
```

Terminal 2:

```bash
cd frontend
pnpm dev
```

Open http://localhost:3000. Backend API docs: http://127.0.0.1:8000/docs.
