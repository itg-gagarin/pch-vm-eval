// Signed session cookie. The cookie holds only the user id and an expiry time,
// signed with AUTH_SECRET so it cannot be forged. The user's role is read from the
// database on every request, so a role change or removal takes effect at once.
import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "pchvm_session";
const SESSION_HOURS = 12;

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) {
    throw new Error("AUTH_SECRET is not set or shorter than 32 characters. Set it in Vercel or in your shell (see README).");
  }
  return s;
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function createSessionValue(userId: number, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: now + SESSION_HOURS * 3600_000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** Returns the user id if the cookie value is genuine and not expired, otherwise null. */
export function readSessionValue(value: string | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { uid, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof uid !== "number" || typeof exp !== "number" || exp < now) return null;
    return uid;
  } catch {
    return null;
  }
}

export function getCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

/** Secure cookies everywhere except plain-http localhost during development. */
function cookieFlags(request: Request): string {
  const local = new URL(request.url).protocol === "http:";
  return `Path=/; HttpOnly; SameSite=Lax${local ? "" : "; Secure"}`;
}

export function sessionCookie(request: Request, value: string): string {
  return `${SESSION_COOKIE}=${value}; ${cookieFlags(request)}; Max-Age=${SESSION_HOURS * 3600}`;
}

export function clearSessionCookie(request: Request): string {
  return `${SESSION_COOKIE}=; ${cookieFlags(request)}; Max-Age=0`;
}
