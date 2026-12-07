import { describe, expect, it } from "vitest";
import { verifySignature } from "../src/webhook/verify";

const encoder = new TextEncoder();

async function sign(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
  return "sha256=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("verifySignature", () => {
  const secret = "test-secret";
  const body = JSON.stringify({ hello: "world" });

  it("accepts a valid signature", async () => {
    const header = await sign(secret, body);
    expect(await verifySignature(secret, encoder.encode(body), header)).toBe(true);
  });

  it("rejects a signature made with a different secret", async () => {
    const header = await sign("other-secret", body);
    expect(await verifySignature(secret, encoder.encode(body), header)).toBe(false);
  });

  it("rejects a tampered body", async () => {
    const header = await sign(secret, body);
    expect(await verifySignature(secret, encoder.encode(body + " "), header)).toBe(false);
  });

  it("rejects missing, malformed or wrong-prefix headers", async () => {
    const data = encoder.encode(body);
    expect(await verifySignature(secret, data, null)).toBe(false);
    expect(await verifySignature(secret, data, "")).toBe(false);
    expect(await verifySignature(secret, data, "sha256=")).toBe(false);
    expect(await verifySignature(secret, data, "sha256=zz")).toBe(false);
    expect(await verifySignature(secret, data, "sha1=abcd")).toBe(false);
  });

  it("rejects when the secret is empty", async () => {
    const header = await sign("test-secret", body);
    expect(await verifySignature("", encoder.encode(body), header)).toBe(false);
  });
});
