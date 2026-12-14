import crypto from "crypto";
import { config } from "../config";

const TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const b64 = (v: string | Buffer) => Buffer.from(v).toString("base64url");
const sign = (data: string) => crypto.createHmac("sha256", config.admin.sessionSecret).update(data).digest("base64url");

/** Constant-time string comparison (hashing first so lengths never leak). */
export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function checkCredentials(username: string, password: string): boolean {
  // Evaluate both so timing does not reveal which field was wrong.
  const userOk = safeEqual(username, config.admin.username);
  const passOk = safeEqual(password, config.admin.password);
  return userOk && passOk;
}

/** Stateless signed token: nothing is stored on disk or in memory. */
export function issueToken(username: string): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + TTL_MS;
  const payload = b64(JSON.stringify({ u: username, exp: expiresAt }));
  return { token: `${payload}.${sign(payload)}`, expiresAt };
}

export function verifyToken(token: string): { username: string } | null {
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length) return null;
  if (!safeEqual(signature, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: unknown; exp?: unknown };
    if (typeof data.u !== "string" || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return { username: data.u };
  } catch {
    return null;
  }
}
