# Vercel and Neon deployment

Set the Vercel project root to `frontend`. Use Next.js framework detection and `pnpm build`; leave the output directory unset. The app uses the Node.js runtime (Node 20.9 or newer). Install the Neon database from Vercel Marketplace and keep the generated `DATABASE_URL` server-side.

## Schema and local draft import

Apply [`migrations/001_docstudio_drafts.sql`](migrations/001_docstudio_drafts.sql) to the Neon database, for example with the Neon SQL editor. It creates `docstudio_drafts` and indexes `owner_id` and `updated_at`.

With `DATABASE_URL` set in the shell, run `pnpm import:drafts -- --dry-run` to validate local files and check each eligible ID against Neon without changing database records. Then run `pnpm import:drafts -- --apply`. The import makes a timestamped backup beside `.data/drafts`, preserves the source files, skips IDs already in Neon, and reports eligible, would-import, skipped-existing, skipped-ownerless, failed, and imported counts. Ownerless files are reported separately and are never assigned to an account.

## Required Vercel environment variables

- `DATABASE_URL`: Neon pooled connection URL from the Vercel Marketplace integration.
- `APP_BASE_URL`: canonical HTTPS deployment URL used for OAuth and editor links.
- `OIDC_ISSUER`: Auth0 issuer URL.
- `OIDC_CLIENT_ID`
- `OIDC_CLIENT_SECRET`
- `AUTH_SECRET`: high entropy secret used to protect browser session cookies.

Set OAuth variables to the existing Auth0 values and configure them for Production and Preview as appropriate. `ALLOWED_USER_IDS` remains optional. Do not use `NEXT_PUBLIC_` for any secret.

The Vercel marketplace integration can provide `DATABASE_URL` at runtime and during builds; this app does not access it during static generation. A missing runtime value returns a clear 503 configuration response from the draft API.
