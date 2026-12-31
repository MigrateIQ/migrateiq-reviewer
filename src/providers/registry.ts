import type { Env } from "../types";
import { callGemini, DEFAULT_GEMINI_MODEL } from "./gemini";
import { callGroq, DEFAULT_GROQ_MODEL } from "./groq";
import { callOpenRouter, DEFAULT_OPENROUTER_MODEL } from "./openrouter";
 
/** One AI model backend. Add a new provider by adding an entry to PROVIDERS below. */
export interface AiProvider {
  /** Stable id used in PROVIDER_ORDER and recorded as the provider used. */
  readonly name: string;
  /** Sends the prompts and returns the model's raw text (expected to be JSON). Throws ProviderError. */
  call(system: string, user: string): Promise<string>;
}
 
interface ProviderDef {
  name: string;
  /** Returns a provider when its key is configured, otherwise undefined. */
  create(env: Env): AiProvider | undefined;
}
 
function def(
  name: string,
  key: (env: Env) => string | undefined,
  model: (env: Env) => string | undefined,
  fallbackModel: string,
  fn: (key: string, model: string, system: string, user: string) => Promise<string>,
): ProviderDef {
  return {
    name,
    create(env) {
      const apiKey = key(env);
      if (!apiKey) return undefined;
      const m = model(env) || fallbackModel;
      return { name, call: (s, u) => fn(apiKey, m, s, u) };
    },
  };
}
 
/** Default fallback order: Groq, Gemini, OpenRouter. */
export const PROVIDERS: ProviderDef[] = [
  def("groq", (e) => e.GROQ_API_KEY, (e) => e.GROQ_MODEL, DEFAULT_GROQ_MODEL, callGroq),
  def("gemini", (e) => e.GEMINI_API_KEY, (e) => e.GEMINI_MODEL, DEFAULT_GEMINI_MODEL, callGemini),
  def("openrouter", (e) => e.OPENROUTER_API_KEY, (e) => e.OPENROUTER_MODEL, DEFAULT_OPENROUTER_MODEL, callOpenRouter),
];
 
/**
 * Providers that have a key, in fallback order. PROVIDER_ORDER (comma-separated names, for example
 * "gemini,groq") overrides the default order; names not listed are left out, unknown and duplicate names ignored.
 */
export function configuredProviders(env: Env): AiProvider[] {
  const wanted = env.PROVIDER_ORDER?.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const unique = wanted && [...new Set(wanted)];
  const defs = unique && unique.length > 0
    ? unique.flatMap((n) => PROVIDERS.filter((p) => p.name === n))
    : PROVIDERS;
  return defs.flatMap((d) => d.create(env) ?? []);
}