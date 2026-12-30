import { ProviderError } from "./errors";
 
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
 
/** Short error code from Groq's error body (for example "model_not_found"). Fixed charset, never free text. */
async function errorCode(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: { code?: unknown } };
    const code = data.error?.code;
    return typeof code === "string" && /^[a-z0-9_.-]{1,64}$/i.test(code) ? ` (${code})` : "";
  } catch {
    return "";
  }
}
 
async function post(apiKey: string, body: object, timeoutMs: number): Promise<Response> {
  try {
    return await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(body),
    });
  } catch {
    throw new ProviderError("Groq request failed or timed out", 0);
  }
}
 
/**
 * Calls Groq's OpenAI-compatible chat API and returns the model's text. Asks for JSON mode,
 * and retries once without it if the model rejects it (400). Never logs prompts or keys.
 */
export async function callGroq(
  apiKey: string,
  model: string,
  system: string,
  user: string,
  timeoutMs = 25_000,
): Promise<string> {
  const base = {
    model,
    temperature: 0.2,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  };
 
  let response = await post(apiKey, { ...base, response_format: { type: "json_object" } }, timeoutMs);
  if (response.status === 400) response = await post(apiKey, base, timeoutMs);
 
  if (!response.ok) {
    throw new ProviderError(
      `Groq request failed with status ${response.status}${await errorCode(response)}`,
      response.status,
    );
  }
 
  const rawBody = await response.text();
  let data: { choices?: Array<{ message?: { content?: string } }> };
  try {
    data = JSON.parse(rawBody);
  } catch {
    // Metadata only: never include the body.
    const type = (response.headers.get("content-type") ?? "unknown").split(";")[0];
    throw new ProviderError(
      `Groq returned a non-JSON body (status ${response.status}, type ${type}, ${rawBody.length} bytes)`,
      502,
    );
  }
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new ProviderError("Groq returned no content", 502);
  return text;
}