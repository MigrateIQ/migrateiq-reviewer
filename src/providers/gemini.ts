import { ProviderError } from "./errors";
 
export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
 
/** Calls Gemini and returns the model's JSON text. Never logs prompts or keys. */
export async function callGemini(
  apiKey: string,
  model: string,
  system: string,
  user: string,
  timeoutMs = 25_000,
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
    }),
  });
  if (!response.ok) {
    throw new ProviderError(`Gemini request failed with status ${response.status}`, response.status);
  }
  const rawBody = await response.text();
  let data: {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  try {
    data = JSON.parse(rawBody);
  } catch {
    // Metadata only: never include the body.
    const type = (response.headers.get("content-type") ?? "unknown").split(";")[0];
    throw new ProviderError(
      `Gemini returned a non-JSON body (status ${response.status}, type ${type}, ${rawBody.length} bytes)`,
      502,
    );
  }
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
  if (!text) throw new ProviderError("Gemini returned no content", 502);
  return text;
}