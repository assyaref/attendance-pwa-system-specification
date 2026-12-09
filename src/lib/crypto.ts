/**
 * Crypto utilities — all biometric material is encrypted before it is ever
 * persisted, and passwords are stored as PBKDF2-SHA256 hashes with per-user
 * salts. Uses the Web Crypto API (requires a secure context: HTTPS or
 * localhost). No plaintext embedding ever reaches a spreadsheet cell.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Plain-ArrayBuffer helpers (WebCrypto BufferSource typing). */
function bytes(s: string): ArrayBuffer {
  const u = enc.encode(s);
  const b = new ArrayBuffer(u.length);
  new Uint8Array(b).set(u);
  return b;
}

export function subtle(): SubtleCrypto {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error(
      "WebCrypto tidak tersedia. Jalankan aplikasi melalui HTTPS (secure context) untuk melindungi data biometrik."
    );
  }
  return crypto.subtle;
}

export function randomHex(bytes = 16): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return Array.from(b)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}

export function toBase64(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}

export function fromBase64(b64: string): ArrayBuffer {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await subtle().digest("SHA-256", bytes(text));
  return Array.from(new Uint8Array(digest))
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}

export async function pbkdf2(password: string, saltHex: string, iterations = 150_000): Promise<string> {
  const key = await subtle().importKey("raw", bytes(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle().deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromBase64(saltHex.length % 4 === 0 ? saltHex : hexToB64(saltHex)), iterations },
    key,
    256
  );
  return toBase64(bits);
}

function hexToB64(hex: string): string {
  const b = new Uint8Array(hex.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return toBase64(b);
}

export async function newSalt(): Promise<string> {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return toBase64(b);
}

/* ----------------------- biometric envelope encryption ---------------------- */

export interface Envelope {
  v: 1;
  alg: "AES-GCM";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  ct: string;
  checksum: string;
  created_at: string;
}

async function deriveAesKey(secret: string, salt: string, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey("raw", bytes(secret), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: fromBase64(salt), iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/** Encrypt a face embedding with AES-256-GCM using a server-issued secret. */
export async function sealEmbedding(embedding: number[], serverSecret: string): Promise<Envelope> {
  const salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
  const iv = toBase64(crypto.getRandomValues(new Uint8Array(12)));
  const iterations = 100_000;
  const key = await deriveAesKey(serverSecret, salt, iterations);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv: fromBase64(iv) }, key, bytes(JSON.stringify(embedding)));
  const checksum = await sha256Hex(toBase64(ct) + serverSecret.length.toString());
  return {
    v: 1,
    alg: "AES-GCM",
    kdf: "PBKDF2-SHA256",
    iterations,
    salt,
    iv,
    ct: toBase64(ct),
    checksum,
    created_at: new Date().toISOString(),
  };
}

export async function openEnvelope(env: Envelope, serverSecret: string): Promise<number[]> {
  const key = await deriveAesKey(serverSecret, env.salt, env.iterations);
  const pt = await subtle().decrypt({ name: "AES-GCM", iv: fromBase64(env.iv) }, key, fromBase64(env.ct));
  return JSON.parse(dec.decode(new Uint8Array(pt))) as number[];
}

/** Encrypt arbitrary payload (e.g. evidence JPEG) into an opaque blob string. */
export async function sealBlob(dataUrl: string, serverSecret: string): Promise<string> {
  const salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
  const iv = toBase64(crypto.getRandomValues(new Uint8Array(12)));
  const key = await deriveAesKey(serverSecret, salt, 60_000);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv: fromBase64(iv) }, key, bytes(dataUrl));
  return JSON.stringify({ v: 1, salt, iv, ct: toBase64(ct) });
}

export async function openBlob(blob: string, serverSecret: string): Promise<string> {
  const parsed = JSON.parse(blob) as { salt: string; iv: string; ct: string };
  const key = await deriveAesKey(serverSecret, parsed.salt, 60_000);
  const pt = await subtle().decrypt({ name: "AES-GCM", iv: fromBase64(parsed.iv) }, key, fromBase64(parsed.ct));
  return dec.decode(new Uint8Array(pt));
}
