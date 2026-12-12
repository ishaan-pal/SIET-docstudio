import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test, { after, before } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const tempDir = mkdtempSync(path.join(process.cwd(), "tests/.draft-auth-"));
function compile(sourcePath, targetPath, rewrite = (source) => source) {
  const source = rewrite(readFileSync(new URL(sourcePath, import.meta.url), "utf8"));
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  writeFileSync(path.join(tempDir, targetPath), output);
}
compile("../src/lib/auth/config.ts", "config.js");
compile("../src/lib/auth/oidc.ts", "oidc.js");
compile("../src/lib/auth/session.ts", "session.js");
compile("../src/lib/auth/handlers.ts", "handlers.js", (source) => source
  .replaceAll("@/lib/auth/config", "./config")
  .replaceAll("@/lib/auth/oidc", "./oidc")
  .replaceAll("@/lib/auth/session", "./session"));
const { getAuthConfig } = require(path.join(tempDir, "config.js"));
const { createSessionCookie } = require(path.join(tempDir, "session.js"));
const { authorizeDraft } = require(path.join(tempDir, "handlers.js"));

const envNames = ["APP_BASE_URL", "OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "AUTH_SECRET"];
const originalEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
before(() => {
  process.env.APP_BASE_URL = "http://localhost:3000";
  process.env.OIDC_ISSUER = "https://tenant.example.auth0.com/";
  process.env.OIDC_CLIENT_ID = "client-id";
  process.env.OIDC_CLIENT_SECRET = "client-secret";
  process.env.AUTH_SECRET = "a".repeat(64);
});
after(() => {
  for (const [name, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(tempDir, { recursive: true, force: true });
});

const draft = (ownerId) => ({ ownerId });

test("unauthenticated users get 401 for owned drafts and cannot read ownerless drafts", async () => {
  const request = new Request("http://localhost:3000/api/drafts/test");
  assert.equal(await authorizeDraft(request, draft("auth0|owner")), "unauthenticated");
  assert.equal(await authorizeDraft(request, draft(undefined)), "notfound");
});

test("an authenticated user can read only their own draft", async () => {
  const config = getAuthConfig();
  const cookie = (await createSessionCookie(config, { sub: "auth0|owner" })).split(";", 1)[0];
  const request = new Request("http://localhost:3000/api/drafts/test", { headers: { cookie } });
  assert.equal(await authorizeDraft(request, draft("auth0|owner")), "ok");
  assert.equal(await authorizeDraft(request, draft("auth0|another-user")), "notfound");
  assert.equal(await authorizeDraft(request, draft(undefined)), "notfound");
});
