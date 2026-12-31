import { describe, expect, it } from "vitest";
import { handleReview, type ReviewDecision } from "../src/review";
import type { Env } from "../src/types";
 
const PKCS8_HEADER_2048 = 26;
const INSTALLATION_TOKEN = "ghs_fake_installation_token";
 
async function makePkcs1Pem(): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  let binary = "";
  for (const b of pkcs8.slice(PKCS8_HEADER_2048)) binary += String.fromCharCode(b);
  const lines = btoa(binary).match(/.{1,64}/g) ?? [];
  return `-----BEGIN RSA PRIVATE KEY-----\n${lines.join("\n")}\n-----END RSA PRIVATE KEY-----`;
}
 
const decision: ReviewDecision = {
  action: "review",
  trigger: "reviewer_requested",
  owner: "Acme",
  repo: "widgets",
  pullNumber: 5,
  installationId: 7,
};
 
type Handler = (url: string, authorization: string) => Response;
 
async function run(env: Env, handler: Handler) {
  const logs: string[] = [];
  const errors: string[] = [];
  const calls: string[] = [];
  const realFetch = globalThis.fetch;
  const realLog = console.log;
  const realError = console.error;
 
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    return handler(url, headers.Authorization ?? "");
  }) as typeof fetch;
  console.log = (message: unknown) => {
    logs.push(String(message));
  };
  console.error = (message: unknown) => {
    errors.push(String(message));
  };
 
  try {
    await handleReview(env, decision);
  } finally {
    globalThis.fetch = realFetch;
    console.log = realLog;
    console.error = realError;
  }
  return { logs, errors, calls };
}
 
const file = (name: string, extra: Record<string, unknown> = {}) => ({
  filename: name,
  status: "modified",
  additions: 1,
  deletions: 1,
  changes: 2,
  patch: "@@ SECRET-DIFF-CONTENT",
  ...extra,
});
 
function githubFake(url: string, authorization: string): Response {
  if (url.includes("/access_tokens")) {
    if (!authorization.startsWith("Bearer eyJ")) return new Response("expected JWT", { status: 401 });
    return Response.json({ token: INSTALLATION_TOKEN }, { status: 201 });
  }
  if (authorization !== `Bearer ${INSTALLATION_TOKEN}`) return new Response("no", { status: 401 });
  const page = Number(new URL(url).searchParams.get("page"));
  if (page === 1) {
    return Response.json([
      ...Array.from({ length: 99 }, (_, i) => file(`src/f${i}.cs`)),
      file("package-lock.json"),
    ]);
  }
  return Response.json([file("src/last.cs"), file("old.cs", { status: "removed", patch: undefined })]);
}
 
describe("handleReview", () => {
  it("authenticates as the App, pages through the files and logs only a summary", async () => {
    const env: Env = { WEBHOOK_SECRET: "x", APP_ID: "123", PRIVATE_KEY: await makePkcs1Pem() };
    const { logs, errors, calls } = await run(env, githubFake);
 
    expect(errors.length).toBe(0);
    expect(calls.length).toBe(3);
    expect(calls[0]).toBe("POST https://api.github.com/app/installations/7/access_tokens");
    expect(calls[1].includes("/repos/Acme/widgets/pulls/5/files")).toBe(true);
 
    const summary = JSON.parse(logs[0]);
    expect(summary.stage).toBe("files");
    expect(summary.totalFiles).toBe(102);
    expect(summary.reviewableFiles).toBe(100);
    expect(summary.skippedByReason).toEqual({ lockfile: 1, deleted: 1 });
    expect(summary.reviewable).toBe(undefined);
 
    const everything = logs.join("\n");
    expect(everything.includes(INSTALLATION_TOKEN)).toBe(false);
    expect(everything.includes("SECRET-DIFF-CONTENT")).toBe(false);
  });
 
  it("accepts a key stored as one line with literal \\n sequences", async () => {
    const pem = (await makePkcs1Pem()).replace(/\n/g, "\\n");
    const { logs, errors } = await run({ WEBHOOK_SECRET: "x", APP_ID: "123", PRIVATE_KEY: pem }, githubFake);
    expect(errors.length).toBe(0);
    expect(JSON.parse(logs[0]).totalFiles).toBe(102);
  });
 
  it("includes file names only when DEBUG_FILES=1", async () => {
    const env: Env = { WEBHOOK_SECRET: "x", APP_ID: "123", PRIVATE_KEY: await makePkcs1Pem(), DEBUG_FILES: "1" };
    const { logs } = await run(env, githubFake);
    const summary = JSON.parse(logs[0]);
    expect(summary.reviewable.length).toBe(100);
    expect(summary.reviewable.includes("src/last.cs")).toBe(true);
  });
 
  it("logs an error and makes no requests when credentials are missing", async () => {
    const { logs, errors, calls } = await run({ WEBHOOK_SECRET: "x" }, githubFake);
    expect(calls.length).toBe(0);
    expect(logs.length).toBe(0);
    expect(errors[0].includes("APP_ID or PRIVATE_KEY")).toBe(true);
  });
 
  it("logs the status when GitHub rejects the token request, without leaking secrets", async () => {
    const pem = await makePkcs1Pem();
    const { errors, logs } = await run(
      { WEBHOOK_SECRET: "x", APP_ID: "123", PRIVATE_KEY: pem },
      () => new Response("bad credentials", { status: 401 }),
    );
    expect(logs.length).toBe(0);
    expect(errors[0].includes("401")).toBe(true);
    expect(errors[0].includes("BEGIN")).toBe(false);
  });
 
  it("logs an error for a key that is not a PEM", async () => {
    const { errors } = await run({ WEBHOOK_SECRET: "x", APP_ID: "123", PRIVATE_KEY: "nonsense" }, githubFake);
    expect(errors[0].includes("not a PEM")).toBe(true);
  });
});