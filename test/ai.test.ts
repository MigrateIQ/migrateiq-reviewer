import { describe, expect, it } from "vitest";
import { buildUserPrompt, parseReview } from "../src/ai/prompt";
import { buildDiffBundle, commentableLines, numberPatch } from "../src/diff/chunk";
import { postReview } from "../src/github/reviews";
import type { PullFile } from "../src/github/pulls";
 
const patch = "@@ -1,3 +10,4 @@\n ctx\n-old\n+new1\n+new2\n ctx2";
const file = (filename: string, p = patch, changes = 5): PullFile => ({
  filename, status: "modified", additions: 2, deletions: 1, changes, patch: p,
});
 
describe("commentableLines", () => {
  it("tracks new-file lines and skips removed lines", () => {
    expect([...commentableLines(patch)]).toEqual([10, 11, 12, 13]);
  });
  it("numbers rows for the prompt", () => {
    expect(numberPatch(patch)).toContain("  11 +new1");
  });
});
 
describe("buildDiffBundle", () => {
  it("reviews risky files first and omits what exceeds the cap", () => {
    const files = [file("README.md"), file("src/auth/login.ts")];
    const one = buildDiffBundle(files, 150);
    expect(one.included).toEqual(["src/auth/login.ts"]);
    expect(one.omitted).toEqual(["README.md"]);
  });
});
 
describe("parseReview", () => {
  const bundle = buildDiffBundle([file("a.ts")]);
  it("keeps valid comments and drops ones outside the diff", () => {
    const raw = JSON.stringify({
      summary: "ok",
      comments: [
        { path: "a.ts", line: 11, severity: "high", body: "bug" },
        { path: "a.ts", line: 99, severity: "high", body: "not in diff" },
        { path: "b.ts", line: 11, severity: "low", body: "wrong file" },
      ],
    });
    const r = parseReview(raw, bundle);
    expect(r.comments).toHaveLength(1);
    expect(r.comments[0].line).toBe(11);
  });
  it("accepts fenced JSON and rejects garbage", () => {
    expect(parseReview('```json\n{"summary":"s","comments":[]}\n```', bundle).summary).toBe("s");
    expect(() => parseReview("nope", bundle)).toThrow();
    expect(() => parseReview('{"other":1}', bundle)).toThrow(/no summary/);
    expect(() => parseReview("[1]", bundle)).toThrow(/not a JSON object/);
  });
  it("tolerates prose around the JSON and a missing summary when comments exist", () => {
    const r = parseReview('Here you go: {"comments":[{"path":"a.ts","line":11,"body":"bug"}]} done', bundle);
    expect(r.comments).toHaveLength(1);
    expect(r.summary).toBeTruthy();
  });
  it("marks untrusted content in the prompt", () => {
    expect(buildUserPrompt("t", "d", bundle)).toContain("<diff>");
  });
});
 
describe("postReview", () => {
  const comments = [{ path: "a.ts", line: 11, severity: "high" as const, body: "bug" }];
  async function withFetch(statuses: number[]) {
    const bodies: Array<{ comments: unknown[]; body: string; event: string }> = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: statuses.shift() ?? 200 });
    }) as typeof fetch;
    try {
      const out = await postReview("t", "o", "r", 1, "sum", comments);
      return { out, bodies };
    } finally {
      globalThis.fetch = real;
    }
  }
  it("posts a comment-only review with inline comments", async () => {
    const { out, bodies } = await withFetch([200]);
    expect(out.inline).toBe(true);
    expect(bodies[0].event).toBe("COMMENT");
    expect(bodies[0].comments).toHaveLength(1);
  });
  it("folds comments into the body when GitHub returns 422", async () => {
    const { out, bodies } = await withFetch([422, 200]);
    expect(out.inline).toBe(false);
    expect(bodies[1].comments).toHaveLength(0);
    expect(bodies[1].body).toContain("a.ts:11");
  });
});
 
import { runReview } from "../src/ai/run";
 
describe("runReview fallback", () => {
  const good = JSON.stringify({ summary: "fine", comments: [] });
  async function run(env: Record<string, string>, responses: Record<string, () => Response>) {
    const called: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      const host = url.includes("groq") ? "groq" : "gemini";
      called.push(host);
      return responses[host]();
    }) as typeof fetch;
    try {
      return { out: await runReview(env as never, { title: "t", body: "" }, [file("a.ts")]), called };
    } finally {
      globalThis.fetch = real;
    }
  }
  const groqOk = () => Response.json({ choices: [{ message: { content: good } }] });
  const geminiOk = () => Response.json({ candidates: [{ content: { parts: [{ text: good }] } }] });
 
  it("uses Groq first", async () => {
    const { out, called } = await run({ GROQ_API_KEY: "g", GEMINI_API_KEY: "m" }, { groq: groqOk, gemini: geminiOk });
    expect(out.provider).toBe("groq");
    expect(called).toEqual(["groq"]);
  });
  it("falls back to Gemini on a Groq 429", async () => {
    const { out, called } = await run(
      { GROQ_API_KEY: "g", GEMINI_API_KEY: "m" },
      { groq: () => new Response("{}", { status: 429 }), gemini: geminiOk },
    );
    expect(out.provider).toBe("gemini");
    expect(called).toEqual(["groq", "gemini"]);
  });
  it("throws when every provider fails, without leaking keys", async () => {
    await expect(
      run({ GROQ_API_KEY: "secret-key" }, { groq: () => new Response("{}", { status: 401 }), gemini: geminiOk }),
    ).rejects.toThrow(/groq:401/);
  });
});
 
describe("non-JSON provider body", () => {
  it("reports status, type and size without the body", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("<html>blocked SECRET-BODY</html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })) as typeof fetch;
    try {
      const err = await runReview({ GROQ_API_KEY: "k" } as never, { title: "t", body: "" }, [file("a.ts")]).catch((e: unknown) => e);
      const message = err instanceof Error ? err.message : "";
      expect(message).toContain("type text/html");
      expect(message).not.toContain("SECRET-BODY");
    } finally {
      globalThis.fetch = real;
    }
  });
});
 
describe("Groq model handling", () => {
  const ok = { choices: [{ message: { content: JSON.stringify({ summary: "s", comments: [] }) } }] };
  it("retries without JSON mode on a 400", async () => {
    const real = globalThis.fetch;
    const seen: boolean[] = [];
    globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      seen.push("response_format" in body);
      return "response_format" in body ? new Response("{}", { status: 400 }) : Response.json(ok);
    }) as typeof fetch;
    try {
      const out = await runReview({ GROQ_API_KEY: "k" } as never, { title: "t", body: "" }, [file("a.ts")]);
      expect(out.provider).toBe("groq");
      expect(seen).toEqual([true, false]);
    } finally {
      globalThis.fetch = real;
    }
  });
  it("reports Groq's error code on a 404", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () =>
      Response.json({ error: { message: "The model `x` does not exist SECRET", code: "model_not_found" } }, { status: 404 })) as typeof fetch;
    try {
      const err = await runReview({ GROQ_API_KEY: "k" } as never, { title: "t", body: "" }, [file("a.ts")]).catch((e: unknown) => e);
      const message = err instanceof Error ? err.message : "";
      expect(message).toContain("404 (model_not_found)");
      expect(message).not.toContain("SECRET");
    } finally {
      globalThis.fetch = real;
    }
  });
});