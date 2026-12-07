const encoder = new TextEncoder();

function hexToBytes(hex: string) {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Verifies the X-Hub-Signature-256 header against the raw request body.
 * Uses crypto.subtle.verify, which compares in constant time.
 */
export async function verifySignature(
  secret: string,
  body: BufferSource,
  header: string | null,
): Promise<boolean> {
  if (!secret || !header) return false;

  const prefix = "sha256=";
  if (!header.startsWith(prefix)) return false;

  const signature = hexToBytes(header.slice(prefix.length));
  if (!signature) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );

  return crypto.subtle.verify("HMAC", key, signature, body);
}
