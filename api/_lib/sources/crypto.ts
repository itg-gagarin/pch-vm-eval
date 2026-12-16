// Encryption for the keys of data sources (migration 0012). The Admin pastes another system's
// key; it is kept in the database only in this encrypted form, and decrypted only on the server,
// just before the app fetches from that system. It is never sent to a browser, logged or audited.
//
// AES-256-GCM (encryption that also detects tampering). The encryption key is derived from
// AUTH_SECRET (a Vercel environment variable) with HKDF and its own label, so a copy of the
// database alone does not reveal any key. If AUTH_SECRET is ever changed, stored keys can no
// longer be read: the Admin pastes them again (docs/DECISIONS.md, 16 Dec 2026).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const LABEL = "pch-vm-eval data source key v1";

function encryptionKey(): Buffer {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET is not set or shorter than 32 characters.");
  return Buffer.from(hkdfSync("sha256", s, "pch-vm-eval", LABEL, 32));
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), data].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(":");
}

/** The key in plain text, or null when it cannot be read (AUTH_SECRET changed, or the value was altered). */
export function decryptSecret(stored: string): string | null {
  const [version, iv, tag, data] = stored.split(":");
  if (version !== "v1" || !iv || !tag || data === undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** The last 4 characters, to tell keys apart on screen ("…a1b2"); nothing for a very short key. */
export function keyHint(plain: string): string {
  return plain.length >= 12 ? plain.slice(-4) : "";
}
