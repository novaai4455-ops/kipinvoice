import { Pool } from "pg";
import { config } from "../config";

let pool: Pool | null = null;

/** Creates the Neon connection pool (pure JavaScript driver: no native build step). */
export function initPool(): Pool | null {
  if (pool) return pool;
  const raw = config.database.url;
  if (!raw) return null;
  // libpq-only parameters are removed; TLS is enabled explicitly below.
  const url = new URL(raw);
  url.searchParams.delete("channel_binding");
  url.searchParams.delete("sslmode");
  pool = new Pool({
    connectionString: url.toString(),
    ssl: true,
    max: 3,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });
  pool.on("error", (err) => console.error("[db] idle client error:", err.message));
  return pool;
}

export function getPool(): Pool | null {
  return pool;
}

/** Test hook: inject a pool (for example an in-memory Postgres). */
export function setPool(p: Pool | null): void {
  pool = p;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end().catch(() => undefined);
    pool = null;
  }
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS invoice_links (
     invoice_number TEXT PRIMARY KEY,
     invoice_id     TEXT NOT NULL DEFAULT '',
     client_name    TEXT NOT NULL DEFAULT '',
     client_email   TEXT NOT NULL DEFAULT '',
     currency       TEXT NOT NULL DEFAULT 'USD',
     total          NUMERIC(14,2) NOT NULL DEFAULT 0,
     payment_link   TEXT NOT NULL DEFAULT '',
     direct_link    TEXT NOT NULL DEFAULT '',
     created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS snapshots (
     kind       TEXT PRIMARY KEY,
     data       JSONB NOT NULL,
     item_count INTEGER NOT NULL DEFAULT 0,
     synced_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS app_settings (
     key        TEXT PRIMARY KEY,
     value      TEXT NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
];

/** Creates the tables on first start; safe to run on every boot. Retries while Neon wakes up. */
export async function ensureSchema(attempts = 3): Promise<void> {
  const p = pool;
  if (!p) return;
  let lastError: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      for (const sql of SCHEMA) await p.query(sql);
      return;
    } catch (err) {
      lastError = err;
      if (i < attempts) await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
  throw lastError;
}
