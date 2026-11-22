const DEFAULT_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 25_000;

export class AIError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AIError";
    this.status = status;
  }
}

type ChatRequest = {
  system: string;
  user: string;
  temperature: number;
  maxTokens: number;
};

function readConfig() {
  const apiKey = process.env.GROQ_API_KEY;
  const model = process.env.GROQ_MODEL;
  if (!apiKey || !model) {
    throw new AIError(
      "The AI assistant is not configured. Set GROQ_API_KEY and GROQ_MODEL in .env.local and restart the server.",
      503,
    );
  }
  return {
    apiKey,
    model,
    url: process.env.GROQ_API_URL || DEFAULT_API_URL,
    timeoutMs: Number(process.env.GROQ_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
    reasoningEffort: process.env.GROQ_REASONING_EFFORT || "",
  };
}

export async function completeChat({ system, user, temperature, maxTokens }: ChatRequest): Promise<string> {
  const cfg = readConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model,
        temperature,
        max_tokens: maxTokens,
        ...(cfg.reasoningEffort ? { reasoning_effort: cfg.reasoningEffort } : {}),
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });

    if (!res.ok) {
      if (res.status === 429) throw new AIError("The AI service is busy. Please try again in a moment.", 429);
      throw new AIError("The AI service could not generate text right now.", 502);
    }

    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content ?? "";
  } catch (err) {
    if (err instanceof AIError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new AIError("The AI service took too long. Please try again.", 504);
    }
    throw new AIError("Could not reach the AI service.", 502);
  } finally {
    clearTimeout(timer);
  }
}