// Lumen's model adapter. Live SERV on claude-haiku-5-5 by default, which bills per token.
// LUMEN_LIVE=0 switches to a stub that never calls a paid API, for tests.
export type Model = (prompt: string) => Promise<string>;

export const stubModel: Model = async (prompt) =>
  `[stub] Reply to: ${prompt.slice(0, 200)}`;

export function servModel(apiKey: string, model: string): Model {
  return async (prompt) => {
    const res = await fetch("https://inference-api.openserv.ai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "Answer briefly and factually. Use only the facts in the user message." },
          { role: "user", content: prompt },
        ],
        max_completion_tokens: 300,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`SERV returned ${res.status}`);
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = j.choices?.[0]?.message?.content;
    if (!text) throw new Error("SERV returned no content");
    return text;
  };
}

export function modelFromEnv(env: NodeJS.ProcessEnv): { model: Model; label: string } {
  // Live SERV by default, on claude-haiku-5-5 (cheapest paid model on SERV). LUMEN_LIVE=0 selects the stub, used by tests.
  if (env.LUMEN_LIVE === "0") return { model: stubModel, label: "stub" };
  if (!env.SERV_API_KEY) throw new Error("Lumen runs live by default and needs SERV_API_KEY (or set LUMEN_LIVE=0 for the stub)");
  const id = env.LUMEN_MODEL ?? "claude-haiku-5-5";
  return { model: servModel(env.SERV_API_KEY, id), label: `serv:${id}` };
}
