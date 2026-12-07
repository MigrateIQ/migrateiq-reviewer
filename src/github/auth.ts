const encoder = new TextEncoder();

function base64UrlEncode(data: string | Uint8Array): string {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function parsePem(pem: string): { label: string; der: Uint8Array } {
  // Accept real line breaks or literal "\n" sequences (single-line env values).
  const text = pem.replace(/\\n/g, "\n").trim();
  const match = /-----BEGIN ([A-Z ]+)-----([\s\S]+?)-----END \1-----/.exec(text);
  if (!match) throw new Error("PRIVATE_KEY is not a PEM block");
  const label = match[1];
  const base64 = match[2].replace(/\s+/g, "");
  const der = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return { label, der };
}

function derLength(n: number): number[] {
  if (n < 128) return [n];
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

/** Wraps a PKCS#1 RSA private key in a PKCS#8 envelope (Web Crypto needs PKCS#8). */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const version = [0x02, 0x01, 0x00];
  const algorithm = [
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  ];
  const octetHeader = [0x04, ...derLength(pkcs1.length)];
  const contentLength =
    version.length + algorithm.length + octetHeader.length + pkcs1.length;
  const header = [0x30, ...derLength(contentLength), ...version, ...algorithm, ...octetHeader];
  const out = new Uint8Array(header.length + pkcs1.length);
  out.set(header, 0);
  out.set(pkcs1, header.length);
  return out;
}

/** Returns PKCS#8 DER bytes from either a PKCS#1 or PKCS#8 PEM. */
export function privateKeyToPkcs8(pem: string): Uint8Array {
  const { label, der } = parsePem(pem);
  if (label === "RSA PRIVATE KEY") return pkcs1ToPkcs8(der);
  if (label === "PRIVATE KEY") return der;
  throw new Error(`Unsupported key type: ${label}`);
}

/** Creates the short-lived JWT that authenticates as the GitHub App. */
export async function createAppJwt(
  appId: string,
  privateKeyPem: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  // slice() copies into a plain ArrayBuffer, which newer TypeScript requires for BufferSource.
  const key = await crypto.subtle.importKey(
    "pkcs8",
    privateKeyToPkcs8(privateKeyPem).slice(),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: appId }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(signingInput)),
  );
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "migrateiq-reviewer",
  };
}

/** Exchanges the App JWT for a token scoped to one installation. */
export async function getInstallationToken(
  jwt: string,
  installationId: number,
): Promise<string> {
  const response = await fetch(
    `https://api.github.com/app/installations/${installationId}/access_tokens`,
    { method: "POST", headers: githubHeaders(jwt) },
  );
  if (!response.ok) {
    throw new Error(`Installation token request failed with status ${response.status}`);
  }
  const data = (await response.json()) as { token?: string };
  if (!data.token) throw new Error("Installation token response had no token");
  return data.token;
}
