import { connection } from "next/server";
import { listCheatsheets } from "@/lib/cheatsheets";

export async function GET() {
  await connection();
  try {
    const cheatsheets = await listCheatsheets();
    return Response.json({ cheatsheets }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[cheatsheets] list failed", error);
    return Response.json({ error: "Could not load cheatsheets right now." }, { status: 500 });
  }
}
