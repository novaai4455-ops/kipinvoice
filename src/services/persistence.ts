/**
 * Neon (PostgreSQL) persistence.
 *
 *  - Admin -> Neon  every BACKUP_INTERVAL_MIN (default 3): pulls fresh clients/invoices/payments from
 *    Servicejoy and saves them, plus every invoice's share links and saved preferences.
 *  - Neon -> Admin  every RESTORE_INTERVAL_MIN (default 4), and immediately at start-up: reloads the saved
 *    copy so data survives redeploys/restarts and newer data written elsewhere is picked up.
 *  - If Servicejoy cannot be reached, the API serves the last saved copy and marks it as stale.
 * Without DATABASE_URL everything still works; nothing is persisted.
 */
import { config } from "../config";
import type { Client, Invoice, Payment } from "../types";
import { closePool, ensureSchema, getPool, initPool } from "./db";
import { listClients, listInvoices, listPayments } from "./servicejoyClient";

export type Kind = "invoices" | "clients" | "payments";
const KINDS: Kind[] = ["invoices", "clients", "payments"];

export interface LinkRecord {
  invoiceNumber: string;
  invoiceId: string;
  clientName: string;
  clientEmail: string;
  currency: string;
  total: number;
  paymentLink: string;
  directLink: string;
  createdAt: string;
}

interface Snap {
  items: unknown[];
  syncedAt: string | null;
  dirty: boolean;
}

const snaps: Record<Kind, Snap> = {
  invoices: { items: [], syncedAt: null, dirty: false },
  clients: { items: [], syncedAt: null, dirty: false },
  payments: { items: [], syncedAt: null, dirty: false },
};
const links = new Map<string, LinkRecord & { dirty: boolean }>();
const prefs = new Map<string, { value: string; dirty: boolean }>();

const state = {
  lastBackupAt: null as string | null,
  lastBackupError: null as string | null,
  lastRestoreAt: null as string | null,
  lastRestoreError: null as string | null,
  backupRunning: false,
  restoreRunning: false,
};
let timers: NodeJS.Timeout[] = [];

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nowIso = () => new Date().toISOString();
export const persistenceEnabled = () => Boolean(getPool());

/* ------------------------------ cache access ------------------------------ */

export function setSnapshot(kind: Kind, items: unknown[]): string {
  const at = nowIso();
  snaps[kind] = { items, syncedAt: at, dirty: true };
  return at;
}

/** Runs the live loader; on failure serves the saved copy (marked stale) when one exists. */
export async function loadWithFallback<T>(
  kind: Kind,
  loader: () => Promise<T[]>,
  cacheable: boolean,
): Promise<{ items: T[]; stale: boolean; syncedAt: string | null }> {
  try {
    const items = await loader();
    const syncedAt = cacheable ? setSnapshot(kind, items) : nowIso();
    return { items, stale: false, syncedAt };
  } catch (err) {
    const snap = snaps[kind];
    if (cacheable && snap.syncedAt) {
      console.warn(`[sync] live ${kind} unavailable, serving saved copy from ${snap.syncedAt}: ${msg(err)}`);
      return { items: snap.items as T[], stale: true, syncedAt: snap.syncedAt };
    }
    throw err;
  }
}

export function applyLinks(invoices: Invoice[]): Invoice[] {
  return invoices.map((inv) => {
    const rec = links.get(inv.invoiceNumber);
    if (!rec) return inv;
    return { ...inv, paymentLink: inv.paymentLink || rec.paymentLink, directLink: rec.directLink || inv.directLink };
  });
}

export async function saveLink(rec: Omit<LinkRecord, "createdAt">): Promise<void> {
  if (!rec.invoiceNumber) return;
  const record = { ...rec, createdAt: nowIso(), dirty: true };
  links.set(rec.invoiceNumber, record);
  await flushLinks();
}

export function getPref(key: string): string {
  return prefs.get(key)?.value ?? "";
}

export async function setPref(key: string, value: string): Promise<void> {
  prefs.set(key, { value, dirty: true });
  await flushPrefs();
}

/* ------------------------------ Neon writes ------------------------------ */

async function flushLinks(): Promise<void> {
  const pool = getPool();
  if (!pool) return;
  for (const rec of links.values()) {
    if (!rec.dirty) continue;
    try {
      await pool.query(
        `INSERT INTO invoice_links (invoice_number, invoice_id, client_name, client_email, currency, total, payment_link, direct_link, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (invoice_number) DO UPDATE SET invoice_id=EXCLUDED.invoice_id, client_name=EXCLUDED.client_name,
           client_email=EXCLUDED.client_email, currency=EXCLUDED.currency, total=EXCLUDED.total,
           payment_link=EXCLUDED.payment_link, direct_link=EXCLUDED.direct_link`,
        [rec.invoiceNumber, rec.invoiceId, rec.clientName, rec.clientEmail, rec.currency, rec.total, rec.paymentLink, rec.directLink, rec.createdAt],
      );
      rec.dirty = false;
    } catch (err) {
      console.error("[sync] could not save link (will retry on next backup):", msg(err));
      return;
    }
  }
}

async function flushPrefs(): Promise<void> {
  const pool = getPool();
  if (!pool) return;
  for (const [key, p] of prefs) {
    if (!p.dirty) continue;
    try {
      await pool.query(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ($1,$2,now())
         ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`,
        [key, p.value],
      );
      p.dirty = false;
    } catch (err) {
      console.error("[sync] could not save preference (will retry):", msg(err));
      return;
    }
  }
}

async function flushSnapshots(): Promise<void> {
  const pool = getPool();
  if (!pool) return;
  for (const kind of KINDS) {
    const s = snaps[kind];
    if (!s.dirty || !s.syncedAt) continue;
    await pool.query(
      `INSERT INTO snapshots (kind, data, item_count, synced_at) VALUES ($1,$2::jsonb,$3,$4)
       ON CONFLICT (kind) DO UPDATE SET data=EXCLUDED.data, item_count=EXCLUDED.item_count, synced_at=EXCLUDED.synced_at`,
      [kind, JSON.stringify(s.items), s.items.length, s.syncedAt],
    );
    s.dirty = false;
  }
}

/** Admin -> Neon: refresh from Servicejoy, then save everything that changed. */
export async function backupToNeon(): Promise<void> {
  const pool = getPool();
  if (!pool || state.backupRunning) return;
  state.backupRunning = true;
  const problems: string[] = [];
  try {
    const [inv, cli, pay] = await Promise.allSettled([listInvoices({}), listClients(), listPayments({})]);
    if (inv.status === "fulfilled") setSnapshot("invoices", inv.value);
    else problems.push(`invoices: ${msg(inv.reason)}`);
    if (cli.status === "fulfilled") setSnapshot("clients", cli.value);
    else problems.push(`clients: ${msg(cli.reason)}`);
    if (pay.status === "fulfilled") setSnapshot("payments", pay.value);
    else problems.push(`payments: ${msg(pay.reason)}`);

    await flushSnapshots();
    await flushLinks();
    await flushPrefs();
    state.lastBackupAt = nowIso();
    state.lastBackupError = problems.length ? `Servicejoy: ${problems.join("; ")}` : null;
  } catch (err) {
    state.lastBackupError = `Neon: ${msg(err)}`;
    console.error("[sync] backup to Neon failed:", msg(err));
  } finally {
    state.backupRunning = false;
  }
}

/** Neon -> Admin: load the saved copy. Never overwrites newer or unsaved local data unless forced. */
export async function restoreFromNeon(force = false): Promise<void> {
  const pool = getPool();
  if (!pool || state.restoreRunning) return;
  state.restoreRunning = true;
  try {
    const snapRows = await pool.query<{ kind: string; data: unknown; synced_at: Date | string }>("SELECT kind, data, synced_at FROM snapshots");
    for (const row of snapRows.rows) {
      if (!KINDS.includes(row.kind as Kind) || !Array.isArray(row.data)) continue;
      const kind = row.kind as Kind;
      const cur = snaps[kind];
      const dbAt = new Date(row.synced_at).toISOString();
      if (force || !cur.syncedAt || (!cur.dirty && dbAt > cur.syncedAt)) {
        snaps[kind] = { items: row.data, syncedAt: dbAt, dirty: false };
      }
    }
    const linkRows = await pool.query(
      "SELECT invoice_number, invoice_id, client_name, client_email, currency, total, payment_link, direct_link, created_at FROM invoice_links",
    );
    for (const r of linkRows.rows) {
      const existing = links.get(r.invoice_number);
      if (existing?.dirty && !force) continue;
      links.set(r.invoice_number, {
        invoiceNumber: r.invoice_number, invoiceId: r.invoice_id, clientName: r.client_name, clientEmail: r.client_email,
        currency: r.currency, total: Number(r.total), paymentLink: r.payment_link, directLink: r.direct_link,
        createdAt: new Date(r.created_at).toISOString(), dirty: false,
      });
    }
    const prefRows = await pool.query<{ key: string; value: string }>("SELECT key, value FROM app_settings");
    for (const r of prefRows.rows) {
      if (prefs.get(r.key)?.dirty && !force) continue;
      prefs.set(r.key, { value: r.value, dirty: false });
    }
    state.lastRestoreAt = nowIso();
    state.lastRestoreError = null;
  } catch (err) {
    state.lastRestoreError = msg(err);
    console.error("[sync] restore from Neon failed:", msg(err));
  } finally {
    state.restoreRunning = false;
  }
}

/** Deletes all saved data in Neon and in memory. Servicejoy data is NOT touched. */
export async function clearSavedData(): Promise<void> {
  const pool = getPool();
  if (pool) {
    await pool.query("DELETE FROM invoice_links");
    await pool.query("DELETE FROM snapshots");
    await pool.query("DELETE FROM app_settings");
  }
  for (const k of KINDS) snaps[k] = { items: [], syncedAt: null, dirty: false };
  links.clear();
  prefs.clear();
}

export async function dataStatus() {
  const pool = getPool();
  let reachable = false;
  if (pool) {
    try {
      await pool.query("SELECT 1");
      reachable = true;
    } catch {
      reachable = false;
    }
  }
  return {
    enabled: Boolean(pool),
    databaseReachable: reachable,
    intervals: { backupMinutes: config.sync.backupMin, restoreMinutes: config.sync.restoreMin },
    lastBackupAt: state.lastBackupAt,
    lastBackupError: state.lastBackupError,
    lastRestoreAt: state.lastRestoreAt,
    lastRestoreError: state.lastRestoreError,
    counts: { invoices: snaps.invoices.items.length, clients: snaps.clients.items.length, payments: snaps.payments.items.length, links: links.size },
  };
}

/** Connects, creates tables, restores saved data, then starts the 3-minute / 4-minute jobs. */
export async function startSync(): Promise<void> {
  if (!initPool()) {
    console.warn("[sync] DATABASE_URL is not set: data will not be saved between restarts.");
    return;
  }
  try {
    await ensureSchema();
    await restoreFromNeon(true);
    console.log(`[sync] Neon connected. Restored ${snaps.invoices.items.length} invoices, ${snaps.clients.items.length} clients, ${links.size} links.`);
  } catch (err) {
    state.lastRestoreError = msg(err);
    console.error("[sync] could not initialise Neon:", msg(err));
  }
  const first = setTimeout(() => void backupToNeon(), 5_000);
  first.unref();
  timers = [
    setInterval(() => void backupToNeon(), config.sync.backupMin * 60_000),
    setInterval(() => void restoreFromNeon(false), config.sync.restoreMin * 60_000),
  ];
  timers.forEach((t) => t.unref());
}

export async function stopSync(): Promise<void> {
  timers.forEach(clearInterval);
  timers = [];
  await closePool();
}

export type { Client, Payment };
