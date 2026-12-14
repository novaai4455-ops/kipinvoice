import { config } from "../config";
import { ServicejoyError } from "../middleware/errors";
import { asNumber, asString, isObj } from "../utils/normalize";

interface CachedToken {
  accessToken: string;
  expiresAt: number; // epoch ms
}

const REFRESH_BUFFER_MS = 60_000; // refresh 60s before expiry
const DEFAULT_TTL_S = 1800; // Servicejoy tokens last 30 minutes

let cached: CachedToken | null = null;
let inflight: Promise<string> | null = null;

async function fetchToken(): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: config.servicejoy.clientId,
    client_secret: config.servicejoy.clientSecret,
  });

  const res = await fetch(`${config.servicejoy.baseUrl}/api/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
    signal: AbortSignal.timeout(20_000),
  });

  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    throw new ServicejoyError(res.status, `Servicejoy token request failed (${res.status})`, json ?? text);
  }
  if (!isObj(json) || !asString(json.access_token)) {
    throw new ServicejoyError(502, "Servicejoy token response did not contain an access_token", json ?? text);
  }

  const token = asString(json.access_token);
  const ttlMs = asNumber(json.expires_in, DEFAULT_TTL_S) * 1000;
  cached = { accessToken: token, expiresAt: Date.now() + ttlMs };
  return token;
}

/** Returns a valid bearer token, refreshing when missing/expiring. Concurrent callers share one request. */
export async function getAccessToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cached && Date.now() < cached.expiresAt - REFRESH_BUFFER_MS) {
    return cached.accessToken;
  }
  if (!inflight) {
    inflight = fetchToken().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export function invalidateToken(): void {
  cached = null;
}
