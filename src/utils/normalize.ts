/**
 * Servicejoy responses are normalised here so the rest of the app depends on
 * one stable shape, whatever casing (snake_case / camelCase / PascalCase) or
 * envelope ({data: [...]}, {items: [...]}) the API returns.
 */
export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const keyOf = (k: string) => k.toLowerCase().replace(/[_\s-]/g, "");

export function pick(o: Obj, ...keys: string[]): unknown {
  const index = new Map<string, string>();
  for (const k of Object.keys(o)) index.set(keyOf(k), k);
  for (const wanted of keys) {
    const real = index.get(keyOf(wanted));
    if (real !== undefined && o[real] !== undefined && o[real] !== null) return o[real];
  }
  return undefined;
}

export function asString(v: unknown, fallback = ""): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return fallback;
}

export function asNumber(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.replace(/[^0-9.\-]/g, ""));
    if (v.trim() !== "" && Number.isFinite(n)) return n;
  }
  return fallback;
}

export function asBool(v: unknown, fallback = false): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return ["true", "1", "yes"].includes(v.toLowerCase());
  if (typeof v === "number") return v !== 0;
  return fallback;
}

const LIST_KEYS = ["data", "items", "results", "records", "value", "invoices", "clients", "payments"];

/** Pulls an array of objects out of any common list envelope. */
export function extractList(payload: unknown, depth = 0): Obj[] {
  if (Array.isArray(payload)) return payload.filter(isObj);
  if (!isObj(payload) || depth > 2) return [];
  for (const key of LIST_KEYS) {
    const v = pick(payload, key);
    if (Array.isArray(v)) return v.filter(isObj);
    if (isObj(v)) {
      const nested = extractList(v, depth + 1);
      if (nested.length) return nested;
    }
  }
  return [];
}

/** Returns "YYYY-MM-DD" for ISO timestamps and Servicejoy's "M/D/YYYY" dates. */
export function asDate(v: unknown): string {
  const s = asString(v).trim();
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (iso) return iso[1];
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  const t = Date.parse(s);
  return Number.isNaN(t) ? s : new Date(t).toISOString().slice(0, 10);
}

/** "2026-12-13" -> "12/13/2026" (the format used in Servicejoy's API examples). */
export function toServicejoyDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : iso;
}

/** Splits "Jane Doe" into first/last name for Servicejoy contacts. */
export function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
