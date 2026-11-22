import type { TaskId } from "./tasks";

export async function generateText(task: TaskId, fields: Record<string, string>): Promise<string> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ task, fields }),
  });
  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!res.ok || !data.text) {
    throw new Error(data.error || "Could not generate text. Please try again.");
  }
  return data.text;
}