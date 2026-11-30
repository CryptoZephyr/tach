// Lumen's model adapter. The default is a stub that answers from the prompt and never calls a paid API.
// The live SERV path runs only when LUMEN_LIVE=1 and SERV_API_KEY is set, because SERV bills per token.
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
  if (env.LUMEN_LIVE === "1") {
    if (!env.SERV_API_KEY) throw new Error("LUMEN_LIVE=1 needs SERV_API_KEY");
    const id = env.LUMEN_MODEL ?? "claude-haiku-5-5";
    return { model: servModel(env.SERV_API_KEY, id), label: `serv:${id}` };
  }
  return { model: stubModel, label: "stub" };
}
