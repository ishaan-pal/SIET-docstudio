# Editor

Next.js app for SIET DocStudio. Setup, document types, and environment variables are in the [repository README](../README.md).

```bash
pnpm install
pnpm dev
```

| Script | What it does |
| --- | --- |
| `pnpm dev` | Development server at http://localhost:3000 |
| `pnpm build` | Production build |
| `pnpm start` | Serve the production build |
| `pnpm lint` | ESLint |

Writing help reads `GROQ_API_KEY` and `GROQ_MODEL` from `.env.local`. Copy `.env.example` to create that file. Restart the dev server after changing it.
