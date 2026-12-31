import { describe, expect, it } from "vitest";
import { configuredProviders } from "../src/providers/registry";
 
const names = (env: Record<string, string>) => configuredProviders(env as never).map((p) => p.name);
 
describe("configuredProviders", () => {
  it("returns only providers with keys, in default order", () => {
    expect(names({ GEMINI_API_KEY: "g", OPENROUTER_API_KEY: "o", GROQ_API_KEY: "q" })).toEqual(["groq", "gemini", "openrouter"]);
    expect(names({ OPENROUTER_API_KEY: "o" })).toEqual(["openrouter"]);
    expect(names({})).toEqual([]);
  });
  it("honors PROVIDER_ORDER, ignoring unknown names and unkeyed providers", () => {
    const env = { GROQ_API_KEY: "q", GEMINI_API_KEY: "g", PROVIDER_ORDER: " Gemini, nope ,groq" };
    expect(names(env)).toEqual(["gemini", "groq"]);
  });
  it("omits providers not listed in PROVIDER_ORDER", () => {
    expect(names({ GROQ_API_KEY: "q", GEMINI_API_KEY: "g", PROVIDER_ORDER: "gemini" })).toEqual(["gemini"]);
  });
  it("does not repeat a provider listed twice", () => {
    expect(names({ GROQ_API_KEY: "q", PROVIDER_ORDER: "groq,groq" })).toEqual(["groq"]);
  });
  it("uses the default order when PROVIDER_ORDER is blank", () => {
    expect(names({ GROQ_API_KEY: "q", PROVIDER_ORDER: "" })).toEqual(["groq"]);
    expect(names({ GROQ_API_KEY: "q", PROVIDER_ORDER: " , " })).toEqual(["groq"]);
  });
});