import { describe, expect, it } from "vitest";
import { kvDedupeStore } from "../src/dedupe";
import worker from "../src/index";
import type { Env } from "../src/types";
 
/** Minimal in-memory stand-in for a KV namespace. */
function fakeKv(opts: { failGet?: boolean } = {}) {
  const data = new Map<string, string>();
  const puts: Array<{ key: string; ttl?: number }> = [];
  const kv = {
    get: async (key: string) => {
      if (opts.failGet) throw new Error("kv down");
      return data.get(key) ?? null;
    },
    put: async (key: string, value: string, o?: { expirationTtl?: number }) => {
      puts.push({ key, ttl: o?.expirationTtl });
      data.set(key, value);
    },
    delete: async (key: string) => void data.delete(key),
  } as unknown as KVNamespace;
  return { kv, data, puts };
}
 
describe("kvDedupeStore", () => {
  it("lets the first caller claim and rejects the second", async () => {
    const { kv, puts } = fakeKv();
    const store = kvDedupeStore(kv);
    expect(await store.claim("k")).toBe(true);
    expect(await store.claim("k")).toBe(false);
    expect(puts[0].ttl).toBeGreaterThanOrEqual(60);
  });
  it("allows a claim again after release", async () => {
    const store = kvDedupeStore(fakeKv().kv);
    await store.claim("k");
    await store.release("k");
    expect(await store.claim("k")).toBe(true);
  });
  it("never sets a TTL below KV's 60 second minimum", async () => {
    const { kv, puts } = fakeKv();
    await kvDedupeStore(kv, 5).claim("k");
    expect(puts[0].ttl).toBe(60);
  });
});
 
const SECRET = "test-secret";
const encoder = new TextEncoder();
async function sign(body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
  return "sha256=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const body = JSON.stringify({
  action: "review_requested",
  number: 3,
  requested_reviewer: { login: "migrateiq-review-bot" },
  repository: { name: "demo", owner: { login: "acme" } },
  installation: { id: 9 },
});
 
async function deliver(env: Env, delivery: string) {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  const realLog = console.log;
  const realError = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    const response = await worker.fetch(
      new Request("http://localhost/webhook", {
        method: "POST",
        body,
        headers: { "x-hub-signature-256": await sign(body), "x-github-event": "pull_request", "x-github-delivery": delivery },
      }),
      env,
      ctx as never,
    );
    await Promise.all(pending);
    return { json: (await response.json()) as { duplicate?: boolean }, jobs: pending.length };
  } finally {
    console.log = realLog;
    console.error = realError;
  }
}
 
describe("webhook deduplication", () => {
  // No APP_ID/PRIVATE_KEY, so the background review stops early and reports failure.
  it("skips a redelivery of a delivery that is still claimed", async () => {
    const { kv, data } = fakeKv();
    data.set("delivery:d-1", "x");
    const out = await deliver({ WEBHOOK_SECRET: SECRET, DEDUPE: kv }, "d-1");
    expect(out.json.duplicate).toBe(true);
    expect(out.jobs).toBe(0);
  });
  it("runs a new delivery of the same PR (explicit re-request)", async () => {
    const { kv, data } = fakeKv();
    data.set("delivery:d-1", "x");
    const out = await deliver({ WEBHOOK_SECRET: SECRET, DEDUPE: kv }, "d-2");
    expect(out.json.duplicate).toBeUndefined();
    expect(out.jobs).toBe(1);
  });
  it("releases the claim when the review could not run, so a redelivery can retry", async () => {
    const { kv, data } = fakeKv();
    await deliver({ WEBHOOK_SECRET: SECRET, DEDUPE: kv }, "d-3");
    expect(data.has("delivery:d-3")).toBe(false);
  });
  it("fails open when KV errors", async () => {
    const out = await deliver({ WEBHOOK_SECRET: SECRET, DEDUPE: fakeKv({ failGet: true }).kv }, "d-5");
    expect(out.json.duplicate).toBeUndefined();
    expect(out.jobs).toBe(1);
  });
  it("works without a KV binding", async () => {
    const out = await deliver({ WEBHOOK_SECRET: SECRET }, "d-6");
    expect(out.jobs).toBe(1);
  });
});