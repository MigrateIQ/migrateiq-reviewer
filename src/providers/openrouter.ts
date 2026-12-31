import { callOpenAICompatible } from "./openai-compatible";
 
/** Free-tier model; availability changes often, so override with OPENROUTER_MODEL. */
export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-oss-20b:free";
 
const CONFIG = { label: "OpenRouter", url: "https://openrouter.ai/api/v1/chat/completions" };
 
/** Calls OpenRouter's OpenAI-compatible chat API and returns the model's text. */
export function callOpenRouter(apiKey: string, model: string, system: string, user: string, timeoutMs = 25_000) {
  return callOpenAICompatible(CONFIG, apiKey, model, system, user, timeoutMs);
}