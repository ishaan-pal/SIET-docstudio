import { connection } from "next/server";
import { handleMe } from "@/lib/auth/handlers";
export async function GET(request: Request) {
  await connection(); // settings are read per request, never frozen into the build
  return handleMe(request);
}
