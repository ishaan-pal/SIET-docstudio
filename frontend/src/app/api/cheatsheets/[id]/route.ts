import { connection } from "next/server";
import { getCheatsheetFile } from "@/lib/cheatsheets";

const asciiFileName = (name: string) => name.replace(/[^\w.\- ]+/g, "_");

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  try {
    const file = await getCheatsheetFile(id);
    if (!file) return Response.json({ error: "Cheatsheet not found." }, { status: 404 });
    const disposition = new URL(request.url).searchParams.get("download") === "1" ? "attachment" : "inline";
    return new Response(new Uint8Array(file.data), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(file.data.byteLength),
        "Content-Disposition": `${disposition}; filename="${asciiFileName(file.fileName)}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=300",
      },
    });
  } catch (error) {
    console.error("[cheatsheets] file read failed", error);
    return Response.json({ error: "Could not load this cheatsheet." }, { status: 500 });
  }
}
