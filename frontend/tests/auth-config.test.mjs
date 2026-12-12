import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

// Load the actual TypeScript config without adding a runtime TS loader dependency.
const require = createRequire(import.meta.url);
const tempDir = mkdtempSync(path.join(tmpdir(), "docstudio-auth-config-"));
const source = readFileSync(new URL("../src/lib/auth/config.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
writeFileSync(path.join(tempDir, "config.cjs"), compiled);
const { ConfigError, getAuthConfig } = require(path.join(tempDir, "config.cjs"));

const validEnv = () => ({
  OIDC_ISSUER: "https://tenant.example.auth0.com/",
  OIDC_CLIENT_ID: "client-id",
  OIDC_CLIENT_SECRET: "client-secret",
  APP_BASE_URL: "https://docs.example.com",
  AUTH_SECRET: "a".repeat(64),
});

test.after(() => rmSync(tempDir, { recursive: true, force: true }));

test("missing OIDC_ISSUER fails closed", () => {
  const env = validEnv();
  delete env.OIDC_ISSUER;
  assert.throws(() => getAuthConfig(env), ConfigError);
});

test("invalid OAuth configuration fails closed", () => {
  for (const env of [
    { ...validEnv(), OIDC_ISSUER: "http://identity.example" },
    { ...validEnv(), APP_BASE_URL: "https://docs.example.com/path" },
    { ...validEnv(), OIDC_CLIENT_ID: "  " },
    { ...validEnv(), OIDC_CLIENT_SECRET: "" },
    { ...validEnv(), AUTH_SECRET: "too-short" },
    { ...validEnv(), MCP_RESOURCE: "https://docs.example.com/api/mcp?bad=1" },
  ]) assert.throws(() => getAuthConfig(env), ConfigError);
});

test("OAuth config defaults to public Auth0 registration and canonical MCP resource", () => {
  const config = getAuthConfig(validEnv());
  assert.equal(config.mcpResource, "https://docs.example.com/api/mcp");
  assert.equal(config.allowedUserIds, null);
});

test("ALLOWED_USER_IDS remains an optional administrative restriction", () => {
  const config = getAuthConfig({ ...validEnv(), ALLOWED_USER_IDS: "auth0|one, auth0|two" });
  assert.deepEqual([...config.allowedUserIds], ["auth0|one", "auth0|two"]);
});
