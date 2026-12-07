import { describe, expect, it } from "vitest";
import worker from "../src/index";
import type { Env } from "../src/types";

const SECRET = "test-secret";
const encoder = new TextEncoder();

async function sign(body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
  return "sha256=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const reviewRequested = JSON.stringify({
  action: "review_requested",
  number: 3,
  requested_reviewer: { login: "migrateiq-review-bot" },
  repository: { name: "demo", owner: { login: "acme" } },
  installation: { id: 9 },
});

async function send(body: string, headers: Record<string, string>, method = "POST", path = "/webhook") {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  const env: Env = { WEBHOOK_SECRET: SECRET }; // no APP_ID/PRIVATE_KEY: background work stops early

  const realLog = console.log;
  const realError = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    const request = new Request(`http://localhost${path}`, {
      method,
      body: method === "POST" ? body : undefined,
      headers,
    });
    const response = await worker.fetch(request, env, ctx as never);
    await Promise.all(pending);
    return { response, backgroundJobs: pending.length };
  } finally {
    console.log = realLog;
    console.error = realError;
  }
}

describe("worker entry point", () => {
  it("accepts a signed review request and schedules the background review", async () => {
    const { response, backgroundJobs } = await send(reviewRequested, {
      "x-hub-signature-256": await sign(reviewRequested),
      "x-github-event": "pull_request",
      "x-github-delivery": "d-1",
    });
    expect(response.status).toBe(200);
    const json = (await response.json()) as { ok: boolean; decision: { action: string; pullNumber: number } };
    expect(json.ok).toBe(true);
    expect(json.decision.action).toBe("review");
    expect(json.decision.pullNumber).toBe(3);
    expect(backgroundJobs).toBe(1);
  });

  it("rejects a bad or missing signature and does no work", async () => {
    const bad = await send(reviewRequested, { "x-hub-signature-256": "sha256=00", "x-github-event": "pull_request" });
    expect(bad.response.status).toBe(401);
    expect(bad.backgroundJobs).toBe(0);

    const missing = await send(reviewRequested, { "x-github-event": "pull_request" });
    expect(missing.response.status).toBe(401);
    expect(missing.backgroundJobs).toBe(0);
  });

  it("returns 200 but schedules nothing for events it ignores", async () => {
    const body = JSON.stringify({ zen: "hello" });
    const { response, backgroundJobs } = await send(body, {
      "x-hub-signature-256": await sign(body),
      "x-github-event": "ping",
    });
    expect(response.status).toBe(200);
    expect(backgroundJobs).toBe(0);
  });

  it("returns 400 for a signed body that is not JSON", async () => {
    const body = "not json";
    const { response } = await send(body, { "x-hub-signature-256": await sign(body), "x-github-event": "pull_request" });
    expect(response.status).toBe(400);
  });

  it("handles routes and methods", async () => {
    expect((await send("", {}, "GET", "/")).response.status).toBe(200);
    expect((await send("", {}, "GET", "/webhook")).response.status).toBe(405);
    expect((await send("", {}, "GET", "/nope")).response.status).toBe(404);
  });
});
