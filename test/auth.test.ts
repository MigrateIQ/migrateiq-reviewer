import { describe, expect, it } from "vitest";
import { createAppJwt, pkcs1ToPkcs8, privateKeyToPkcs8 } from "../src/github/auth";
 
const PKCS8_HEADER_2048 = 26; // fixed-size PKCS#8 prefix for a 2048-bit RSA key
 
async function makeKey() {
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
  return { pair, pkcs8 };
}
 
function toPem(label: string, der: Uint8Array): string {
  let binary = "";
  for (const b of der) binary += String.fromCharCode(b);
  const lines = btoa(binary).match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}
 
function b64urlToBytes(value: string) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
 
describe("private key conversion", () => {
  it("wraps PKCS#1 into the same bytes as a native PKCS#8 export", async () => {
    const { pkcs8 } = await makeKey();
    const pkcs1 = pkcs8.slice(PKCS8_HEADER_2048);
    expect(Array.from(pkcs1ToPkcs8(pkcs1))).toEqual(Array.from(pkcs8));
  });
 
  it("accepts PKCS#1 PEM with real or literal \\n line breaks, and PKCS#8 PEM", async () => {
    const { pkcs8 } = await makeKey();
    const expected = Array.from(pkcs8);
    const rsaPem = toPem("RSA PRIVATE KEY", pkcs8.slice(PKCS8_HEADER_2048));
    expect(Array.from(privateKeyToPkcs8(rsaPem))).toEqual(expected);
    expect(Array.from(privateKeyToPkcs8(rsaPem.trim().replace(/\n/g, "\\n")))).toEqual(expected);
    expect(Array.from(privateKeyToPkcs8(toPem("PRIVATE KEY", pkcs8)))).toEqual(expected);
  });
 
  it("rejects text that is not a supported PEM key", () => {
    let threw = 0;
    for (const bad of ["", "not a key", toPem("CERTIFICATE", new Uint8Array([1, 2, 3]))]) {
      try {
        privateKeyToPkcs8(bad);
      } catch {
        threw++;
      }
    }
    expect(threw).toBe(3);
  });
});
 
describe("createAppJwt", () => {
  it("creates an RS256 JWT with the right claims that verifies with the public key", async () => {
    const { pair, pkcs8 } = await makeKey();
    const pem = toPem("RSA PRIVATE KEY", pkcs8.slice(PKCS8_HEADER_2048));
    const now = 1_800_000_000;
    const jwt = await createAppJwt("12345", pem, now);
 
    const [h, p, s] = jwt.split(".");
    const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h)));
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
    expect(header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(payload).toEqual({ iat: now - 60, exp: now + 540, iss: "12345" });
 
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      pair.publicKey,
      b64urlToBytes(s),
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(valid).toBe(true);
  });
});