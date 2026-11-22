import { NextResponse } from "next/server";
import { AIError } from "@/lib/ai/groq";
import { runTask } from "@/lib/ai/run-task";

export async function POST(request: Request) {
  let body: { task?: unknown; fields?: unknown };

  try {
    const parsed: unknown = await request.json();
    body = parsed && typeof parsed === "object" ? (parsed as typeof body) : {};
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  try {
    const text = await runTask(body.task, body.fields);
    return NextResponse.json({ text });
  } catch (err) {
    if (err instanceof AIError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }

    return NextResponse.json(
      { error: "Something went wrong. Please try again." },
      { status: 500 }
    );
  }
}