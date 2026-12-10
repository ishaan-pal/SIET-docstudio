// Redirect URI to register at the identity provider: https://<host>/api/auth/callback
import { connection } from "next/server";
import { handleCallback } from "@/lib/auth/handlers";
export async function GET(request: Request) {
  await connection(); // settings are read per request, never frozen into the build
  return handleCallback(request);
}
