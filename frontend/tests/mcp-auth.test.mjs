import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test, { before, after } from "node:test";
import ts from "typescript";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const require = createRequire(import.meta.url);
const tempDir = mkdtempSync(path.join(process.cwd(), "tests/.mcp-auth-"));
const compile = (sourcePath, targetPath) => {
  const source = readFileSync(new URL(sourcePath, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  writeFileSync(path.join(tempDir, targetPath), output);
};
compile("../src/lib/auth/config.ts", "config.js");
compile("../src/lib/auth/oidc.ts", "oidc.js");
compile("../src/lib/auth/mcp-auth.ts", "mcp-auth.js");
const { clearProviderCache } = require(path.join(tempDir, "oidc.js"));
const { authenticateMcp } = require(path.join(tempDir, "mcp-auth.js"));

const issuer = "https://identity.example";
const resource = "https://docs.example.com/api/mcp";
let privateKey;
let jwks;

before(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = "test-key";
  publicJwk.use = "sig";
  publicJwk.alg = "RS256";
  jwks = { keys: [publicJwk] };
  globalThis.fetch = async (input) => {
    const url = String(input);
    const body = url.includes("openid-configuration")
      ? { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` }
      : jwks;
    return Response.json(body, { headers: { "cache-control": "public, max-age=300" } });
  };
});

after(() => {
  clearProviderCache();
  rmSync(tempDir, { recursive: true, force: true });
});

const config = (allowedUserIds = null) => ({ issuer, mcpResource: resource, allowedUserIds });

async function token(audience = resource, subject = "google-oauth2|student") {
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

test("MCP rejects missing and invalid Bearer tokens with HTTP 401", async () => {
  const missing = await authenticateMcp(new Request("https://docs.example.com/api/mcp"), config());
  assert.equal(missing.status, 401);
  assert.match(missing.headers.get("www-authenticate"), /oauth-protected-resource/);

  const invalid = await authenticateMcp(new Request("https://docs.example.com/api/mcp", {
    headers: { authorization: "Bearer not-a-jwt" },
  }), config());
  assert.equal(invalid.status, 401);
});

test("MCP accepts valid Auth0-style tokens and rejects the wrong resource audience", async () => {
  const valid = await authenticateMcp(new Request("https://docs.example.com/api/mcp", {
    headers: { authorization: `Bearer ${await token()}` },
  }), config());
  assert.deepEqual(valid, { userId: "google-oauth2|student" });

  const wrongAudience = await authenticateMcp(new Request("https://docs.example.com/api/mcp", {
    headers: { authorization: `Bearer ${await token("https://other.example/api/mcp")}` },
  }), config());
  assert.equal(wrongAudience.status, 401);
});

test("an explicit administrative allowlist rejects an otherwise valid identity with HTTP 403", async () => {
  const response = await authenticateMcp(new Request("https://docs.example.com/api/mcp", {
    headers: { authorization: `Bearer ${await token()}` },
  }), config(new Set(["auth0|administrator"])));
  assert.equal(response.status, 403);
});
