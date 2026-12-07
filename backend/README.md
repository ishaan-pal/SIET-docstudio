# API

FastAPI service for SIET DocStudio. Editing and PDF export run in the browser; this process serves a health check and the shared document schema. See the [repository README](../README.md) for the full workspace.

```bash
uv sync
uv run fastapi dev app/main.py
```

Requires Python 3.12. [uv](https://docs.astral.sh/uv/) installs the locked dependencies from `uv.lock`.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Liveness check |
| `GET /docs` | OpenAPI UI |

The browser origin allowed by CORS is `http://localhost:3000`.
