// Starts sign-in: /api/auth/login?next=/import/<id> redirects to the identity provider's hosted login page.
import { connection } from "next/server";
import { handleLogin } from "@/lib/auth/handlers";
export async function GET(request: Request) {
  await connection(); // settings are read per request, never frozen into the build
  return handleLogin(request);
}
