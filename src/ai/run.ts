import { buildDiffBundle, DEFAULT_MAX_DIFF_CHARS, type DiffBundle } from "../diff/chunk";
import type { PullFile } from "../github/pulls";
import { ProviderError } from "../providers/errors";
import { callGemini, DEFAULT_GEMINI_MODEL } from "../providers/gemini";
import { callGroq, DEFAULT_GROQ_MODEL } from "../providers/groq";
import type { Env } from "../types";
import { buildUserPrompt, parseReview, SYSTEM_PROMPT, type ReviewResult } from "./prompt";
 
type Call = (system: string, user: string) => Promise<string>;
 
/** Providers that have a key, in fallback order: Groq, then Gemini. */
export function configuredProviders(env: Env): Array<{ name: string; call: Call }> {
  const list: Array<{ name: string; call: Call }> = [];
  if (env.GROQ_API_KEY) {
    const key = env.GROQ_API_KEY;
    list.push({ name: "groq", call: (s, u) => callGroq(key, env.GROQ_MODEL || DEFAULT_GROQ_MODEL, s, u) });
  }
  if (env.GEMINI_API_KEY) {
    const key = env.GEMINI_API_KEY;
    list.push({ name: "gemini", call: (s, u) => callGemini(key, env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL, s, u) });
  }
  return list;
}
 
/**
 * Builds the prompt, then tries each configured provider in order. Falls back on
 * retryable errors (429, 5xx, timeout) and on unusable model output; any other
 * error (for example a 401 bad key) is also skipped so a later provider can still serve.
 */
export async function runReview(
  env: Env,
  meta: { title: string; body: string },
  files: PullFile[],
): Promise<{ bundle: DiffBundle; result: ReviewResult; provider: string }> {
  const cap = Number(env.MAX_DIFF_CHARS) || DEFAULT_MAX_DIFF_CHARS;
  const bundle = buildDiffBundle(files, cap);
  if (bundle.included.length === 0) throw new Error("No file fit under the diff size cap");
  const user = buildUserPrompt(meta.title, meta.body, bundle);
 
  const failures: string[] = [];
  for (const { name, call } of configuredProviders(env)) {
    try {
      const raw = await call(SYSTEM_PROMPT, user);
      return { bundle, result: parseReview(raw, bundle), provider: name };
    } catch (error) {
      // Only fixed strings here: never include provider output or error text that could echo it.
      const reason =
        error instanceof ProviderError
          ? error.message.includes("non-JSON") || error.message.includes("(")
            ? error.message
            : error.status
          : error instanceof Error && error.message.startsWith("Model output")
            ? error.message
            : error instanceof Error
              ? error.name
              : "unknown";
      failures.push(`${name}:${reason}`);
    }
  }
  throw new Error(`All AI providers failed (${failures.join(", ") || "none configured"})`);
}