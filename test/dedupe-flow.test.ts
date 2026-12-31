import { beforeEach, describe, expect, it, vi } from "vitest";
 
const handleReview = vi.fn();
vi.mock("../src/review", () => ({ handleReview: (...a: unknown[]) => handleReview(...a) }));
 
import { kvDedupeStore } from "../src/dedupe";
import worker from "../src/index";
import type { Env } from "../src/types";
 
const SECRET = "s";
const enc = new TextEncoder();
async function sign(body: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return "sha256=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const body = JSON.stringify({
  action: "review_requested",
  number: 3,
  requested_reviewer: { login: "migrateiq-review-bot" },
  repository: { name: "demo", owner: { login: "acme" } },
  installation: { id: 9 },
});
 
function fakeKv(opts: { failDelete?: boolean } = {}) {
  const data = new Map<string, { value: string; ttl?: number }>();
  const kv = {
    get: async (k: string) => data.get(k)?.value ?? null,
    put: async (k: string, value: string, o?: { expirationTtl?: number }) => void data.set(k, { value, ttl: o?.expirationTtl }),
    delete: async (k: string) => {
      if (opts.failDelete) throw new Error("kv delete failed");
      data.delete(k);
    },
  } as unknown as KVNamespace;
  return { kv, data };
}
 
async function deliver(env: Env, id: string) {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  const res = await worker.fetch(
    new Request("http://x/webhook", {
      method: "POST",
      body,
      headers: { "x-hub-signature-256": await sign(body), "x-github-event": "pull_request", "x-github-delivery": id },
    }),
    env,
    ctx as never,
  );
  const settled = await Promise.allSettled(pending);
  return { res, settled };
}
 
beforeEach(() => {
  handleReview.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
 
describe("claim lifetime", () => {
  it("holds a claim only briefly while the review runs", async () => {
    const { kv, data } = fakeKv();
    let finish!: (v: boolean) => void;
    handleReview.mockReturnValue(new Promise<boolean>((r) => (finish = r)));
    const pending: Promise<unknown>[] = [];
    await worker.fetch(
      new Request("http://x/webhook", {
        method: "POST",
        body,
        headers: { "x-hub-signature-256": await sign(body), "x-github-event": "pull_request", "x-github-delivery": "d1" },
      }),
      { WEBHOOK_SECRET: SECRET, DEDUPE: kv },
      { waitUntil: (p: Promise<unknown>) => void pending.push(p) } as never,
    );
    // Review still running (or the Worker was killed): the claim must expire soon so a redelivery can retry.
    expect(data.get("delivery:d1")?.ttl).toBeLessThanOrEqual(15 * 60);
    finish(true);
    await Promise.all(pending);
  });
 
  it("extends the claim to a long TTL after a successful review", async () => {
    const { kv, data } = fakeKv();
    handleReview.mockResolvedValue(true);
    await deliver({ WEBHOOK_SECRET: SECRET, DEDUPE: kv }, "d2");
    expect(data.get("delivery:d2")?.ttl).toBeGreaterThanOrEqual(60 * 60);
  });
 
  it("frees the claim after a failed review", async () => {
    const { kv, data } = fakeKv();
    handleReview.mockResolvedValue(false);
    await deliver({ WEBHOOK_SECRET: SECRET, DEDUPE: kv }, "d3");
    expect(data.has("delivery:d3")).toBe(false);
  });
 
  it("does not leave an unhandled rejection when KV release fails", async () => {
    const { kv } = fakeKv({ failDelete: true });
    handleReview.mockResolvedValue(false);
    const { settled } = await deliver({ WEBHOOK_SECRET: SECRET, DEDUPE: kv }, "d4");
    expect(settled.every((s) => s.status === "fulfilled")).toBe(true);
  });
});
 
describe("store ttl", () => {
  it("claims short and completes long", async () => {
    const { kv, data } = fakeKv();
    const store = kvDedupeStore(kv);
    await store.claim("k");
    const claimTtl = data.get("k")!.ttl!;
    await store.complete("k");
    expect(data.get("k")!.ttl!).toBeGreaterThan(claimTtl);
  });
});