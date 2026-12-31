import { callOpenAICompatible } from "./openai-compatible";
 
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
 
const CONFIG = { label: "Groq", url: "https://api.groq.com/openai/v1/chat/completions" };
 
/** Calls Groq's OpenAI-compatible chat API and returns the model's text. */
export function callGroq(apiKey: string, model: string, system: string, user: string, timeoutMs = 25_000) {
  return callOpenAICompatible(CONFIG, apiKey, model, system, user, timeoutMs);
}