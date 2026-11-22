import { AIError, completeChat } from "./groq";
import { getTask, type TaskDefinition } from "./tasks";

const clip = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function buildUserMessage(task: TaskDefinition, input: Record<string, unknown>): string {
  return task.fields
    .map((spec) => {
      const value = clip(input[spec.key], spec.max);

      if (spec.required && !value) {
        throw new AIError(`Please fill in "${spec.label}".`, 400);
      }
      if (spec.minLength && value.length < spec.minLength) {
        throw new AIError(`Please add a little more detail to "${spec.label}".`, 400);
      }

      const shown = value || spec.fallback || "(not provided)";
      return value.includes("\n") ? `${spec.label}:\n${shown}` : `${spec.label}: ${shown}`;
    })
    .join("\n");
}

function clean(raw: string, headingPattern?: RegExp): string {
  return raw
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !(headingPattern && headingPattern.test(line)))
    .join("\n")
    .replace(/^["“”]+|["“”]+$/g, "")
    .trim();
}

export async function runTask(taskId: unknown, input: unknown): Promise<string> {
  const task = getTask(taskId);
  if (!task) throw new AIError("Unknown task.", 400);

  const fields = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const user = buildUserMessage(task, fields);

  const raw = await completeChat({
    system: task.systemPrompt,
    user,
    temperature: task.temperature,
    maxTokens: task.maxTokens,
  });

  const text = clean(raw, task.headingPattern);
  if (!text) throw new AIError("The AI returned an empty response. Please try again.", 502);
  return text;
}