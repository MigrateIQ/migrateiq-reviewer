import { ProviderError } from "./errors";
 
export interface OpenAICompatibleConfig {
  /** Display name used in error messages, for example "Groq". */
  label: string;
  /** Full chat completions URL. */
  url: string;
  /** Extra headers (for example OpenRouter attribution headers). */
  headers?: Record<string, string>;
}
 
/** Short error code from the error body (for example "model_not_found"). Fixed charset, never free text. */
async function errorCode(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: { code?: unknown } };
    const code = data.error?.code;
    const text = typeof code === "number" && Number.isFinite(code) ? String(code) : code;
    return typeof text === "string" && /^[a-z0-9_.-]{1,64}$/i.test(text) ? ` (${text})` : "";
  } catch {
    return "";
  }
}
 
async function post(cfg: OpenAICompatibleConfig, apiKey: string, body: object, timeoutMs: number): Promise<Response> {
  try {
    return await fetch(cfg.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, ...cfg.headers },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(body),
    });
  } catch {
    throw new ProviderError(`${cfg.label} request failed or timed out`, 0);
  }
}
 
/**
 * Calls any OpenAI-compatible chat completions API and returns the model's text. Asks for JSON mode,
 * and retries once without it if the model rejects it (400). Never logs prompts or keys.
 */
export async function callOpenAICompatible(
  cfg: OpenAICompatibleConfig,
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
 
  let response = await post(cfg, apiKey, { ...base, response_format: { type: "json_object" } }, timeoutMs);
  if (response.status === 400) response = await post(cfg, apiKey, base, timeoutMs);
 
  if (!response.ok) {
    throw new ProviderError(
      `${cfg.label} request failed with status ${response.status}${await errorCode(response)}`,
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
      `${cfg.label} returned a non-JSON body (status ${response.status}, type ${type}, ${rawBody.length} bytes)`,
      502,
    );
  }
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new ProviderError(`${cfg.label} returned no content`, 502);
  return text;
}