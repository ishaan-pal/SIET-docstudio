# SIET DocStudio

<p>
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=nextdotjs&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white">
  <img alt="TipTap" src="https://img.shields.io/badge/TipTap-111111?style=for-the-badge&logo=tiptap&logoColor=white">
  <img alt="Python" src="https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white">
</p>

A browser workspace for B.Tech. documents at the State Institute of Engineering and Technology, Nilokheri. Pages follow the institute layout: cover, declaration, certificate, acknowledgements, abstract, table of contents, lists of figures and tables, abbreviations, chapters, and references.

Drafts stay in the browser. A finished document downloads as a PDF.

## Document types

| Type | Contents |
| --- | --- |
| Project report | Front matter, seven technical chapters, and references |
| Seminar report | The same chapter outline, with a required certificate page |
| Project synopsis | SIET cover and declaration, four chapters, and a bibliography |
| Practical file | A shorter five-chapter outline for practical work |

Page numbers, the table of contents, and the lists of figures and tables are filled in from the document as you edit.

## In the editor

- A4 pages, SIET front matter, numbered chapters, and automatic reference numbers
- Rich text, tables, and figures; certificate scans can be rotated and cropped
- Section guidance for length, tone, and what belongs on the page
- Optional writing help for the acknowledgement and the abstract

Writing help calls [Groq](https://groq.com) from the Next.js server. The API key stays on the server. The editor runs without it.

## Requirements

- [Node.js](https://nodejs.org) 20.9 or newer
- [pnpm](https://pnpm.io) 12, the version pinned in `frontend/package.json`
- [Python](https://www.python.org) 3.12 and [uv](https://docs.astral.sh/uv/), only if you run the API

## Run locally

```bash
cd frontend
corepack enable
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). The public homepage is available without signing in; protected drafts and MCP access require Auth0 OAuth.

## Notes and cheatsheets

The study library reads its catalogue from the Neon `public.docstudio_cheatsheets` table. Each row stores the title, subject, original filename, MIME type, byte size, upload timestamp, and PDF bytes (`BYTEA`). Files are limited to 10 MiB.

To add a PDF, first make sure `DATABASE_URL` points to the intended Neon database. You can export it in your shell or put it in `frontend/.env.local` (never commit that file). The uploader also checks `.env.development.local`, `.env.production.local`, and `.env` when `DATABASE_URL` is not already set in the shell.

From the `frontend` directory:

```bash
pnpm install
pnpm cheatsheets:add -- "./path/to/python-cheatsheet.pdf" "Python Quick Reference" "Programming"
```

The subject is optional; it defaults to `General`.

PowerShell users can set the production URL for the current terminal session before uploading:

```powershell
$env:DATABASE_URL = "YOUR_NEON_DATABASE_URL"
pnpm cheatsheets:add -- ".\\path\\to\\python-cheatsheet.pdf" "Python Quick Reference" "Programming"
```

Use the direct Neon connection string for this one-off upload and keep it private. The uploader validates the PDF header, filename, title, subject, and size before inserting it. Once uploaded, the file appears in the Cheatsheets folder automatically; the page refreshes its listing periodically and has a manual Refresh control.

## Authentication and MCP

The application uses Auth0 OAuth for browser sessions and Bearer-token authentication for the Streamable HTTP MCP endpoint at `/api/mcp`. Configure the confidential Auth0 client and Google Social Connection, then set `APP_BASE_URL`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, and `AUTH_SECRET` in `frontend/.env.local`. `MCP_RESOURCE` is optional and defaults to `${APP_BASE_URL}/api/mcp`.

Google registration is open when `ALLOWED_USER_IDS` is unset. Set it only when an administrator needs to restrict access to specific Auth0 subject IDs. There is no secret-in-URL MCP connector or anonymous access to protected drafts. Give MCP clients the canonical URL `https://<host>/api/mcp` and complete the OAuth authorization flow.

Editing and PDF export run in the browser. The API is optional: it serves a health check and the document metadata schema.

```bash
cd backend
uv sync
uv run fastapi dev app/main.py
```

Health check: [http://127.0.0.1:8000/api/health](http://127.0.0.1:8000/api/health). Interactive docs: [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs).

## Writing help

Copy the example environment file, set a Groq key and model, and restart `pnpm dev`:

```bash
cp frontend/.env.example frontend/.env.local
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `GROQ_API_KEY` | yes | Server-side Groq key |
| `GROQ_MODEL` | yes | Model id, for example `llama-3.3-70b-versatile` |
| `GROQ_API_URL` | no | Chat completions URL. Defaults to Groq’s OpenAI-compatible endpoint |
| `GROQ_TIMEOUT_MS` | no | Request timeout in milliseconds. Default `25000` |
| `GROQ_REASONING_EFFORT` | no | Forwarded when the model supports it |

`.env.local` is ignored by git. `.env.example` lists the variable names with empty values.

## Layout

```
frontend/   Next.js editor, PDF export, and the writing-help route
backend/    FastAPI service
```

Browser-authored documents remain in browser storage. Documents created through MCP are persisted by the server and can be opened in the editor by their authenticated owner. Writing help sends the fields for that page to Groq.

## Contributors

<table>
  <tr>
    <td align="center">
      <a href="https://github.com/ishaan-pal">
        <img src="https://github.com/ishaan-pal.png?size=100" width="80" height="80" alt="Ishaan Pal"/><br/>
        <sub><b>Ishaan Pal</b></sub>
      </a>
    </td>
    <td align="center">
      <img src="https://ui-avatars.com/api/?name=Grok&size=100&background=111111&color=ffffff&bold=true&format=png" width="80" height="80" alt="Grok"/><br/>
      <sub><b>Grok</b></sub>
    </td>
    <td align="center">
      <img src="https://ui-avatars.com/api/?name=Codex&size=100&background=111111&color=ffffff&bold=true&format=png" width="80" height="80" alt="Codex"/><br/>
      <sub><b>Codex</b></sub>
    </td>
  </tr>
</table>
