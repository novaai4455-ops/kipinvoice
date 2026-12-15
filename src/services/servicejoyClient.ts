/**
 * Typed wrapper around the Servicejoy REST API.
 * Request/response shapes follow https://www.servicejoy.com/api-docs.html
 *
 *  - Dates are exchanged as "M/D/YYYY" strings.
 *  - Clients hold contacts[]; the primary contact receives the invoice email.
 *  - Invoice lines use item_title / descr / cost / qty / tax1_rate.
 *  - ChangeInvoiceState targets an invoice NUMBER (0 = deleted, 1 = active, 2 = archived).
 *  - payment_link is only returned when an invoice is created via the Submission endpoints.
 */
import { config } from "../config";
import { ServicejoyError } from "../middleware/errors";
import type { ChangeStateInput, CreateClientInput, ListInvoicesQuery, ListPaymentsQuery, SendInvoiceInput } from "../schemas";
import type { Client, Invoice, InvoiceStatus, Payment, SendInvoiceResult } from "../types";
import { getAccessToken, invalidateToken } from "./servicejoyAuth";
import {
  Obj, asBool, asDate, asNumber, asString, extractList, isObj, pick, round2, splitName, toServicejoyDate,
} from "../utils/normalize";

interface RequestOptions {
  query?: Record<string, string | undefined>;
  body?: unknown;
}

/** Performs an authenticated call. Returns null for 204 / empty bodies. Retries once on 401. */
async function request(method: "GET" | "POST", path: string, opts: RequestOptions = {}, isRetry = false): Promise<unknown> {
  const url = new URL(path, config.servicejoy.baseUrl);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== "") url.searchParams.set(k, v);
  }

  const token = await getAccessToken(isRetry);
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });

  if (res.status === 401 && !isRetry) {
    invalidateToken();
    return request(method, path, opts, true);
  }

  // Read as text first: 204 and empty 200 bodies must never reach JSON.parse.
  const text = res.status === 204 ? "" : await res.text();
  let parsed: unknown = null;
  if (text.trim() !== "") {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    throw new ServicejoyError(res.status, upstreamMessage(parsed, res.status), parsed);
  }
  return parsed;
}

function upstreamMessage(body: unknown, status: number): string {
  if (isObj(body)) {
    const m = pick(body, "message", "error_description", "error", "title", "detail");
    if (typeof m === "string" && m.trim()) return m;
    const errors = pick(body, "errors");
    if (isObj(errors)) {
      const first = Object.values(errors).flat()[0];
      if (typeof first === "string") return first;
    }
  }
  if (typeof body === "string" && body.trim() && body.length < 300) return body;
  return `Servicejoy request failed (${status})`;
}

/* ------------------------------ Clients ------------------------------ */

export function normalizeClient(o: Obj): Client {
  const contacts = pick(o, "contacts");
  const list = Array.isArray(contacts) ? contacts.filter(isObj) : [];
  // Primary contact = first one that has an email address.
  const primary: Obj = list.find((c) => asString(pick(c, "email"))) ?? list[0] ?? {};
  return {
    id: asString(pick(o, "client_org_id", "clientOrgId", "id", "client_id")),
    name: asString(pick(o, "name", "client_name", "company_name")),
    email: asString(pick(primary, "email")) || asString(pick(o, "email")),
    contactName: `${asString(pick(primary, "first_name", "firstName"))} ${asString(pick(primary, "last_name", "lastName"))}`.trim(),
    phone: asString(pick(primary, "mobile_phone", "mobilePhone")) || asString(pick(o, "phone")),
    enableLogin: asBool(pick(primary, "enable_login", "enableLogin")),
  };
}

export async function listClients(): Promise<Client[]> {
  const data = await request("GET", "/api/Clients");
  return extractList(data).map(normalizeClient).filter((c) => c.id || c.name);
}

// POST /api/Clients: client_org_id omitted/0 creates a new client.
export async function createClient(input: CreateClientInput): Promise<Client> {
  const person = splitName(input.contactName || input.name);
  const data = await request("POST", "/api/Clients", {
    body: {
      name: input.name,
      phone: input.phone || undefined,
      contacts: [
        {
          first_name: person.first,
          last_name: person.last || undefined,
          email: input.email,
          mobile_phone: input.phone || undefined,
          enable_login: input.enableLogin,
        },
      ],
    },
  });
  const o: Obj = isObj(data) ? data : {};
  const created = normalizeClient(o);
  // If Servicejoy replies with an empty body, echo what we sent so the UI still updates.
  return created.name
    ? created
    : { id: created.id, name: input.name, email: input.email, contactName: input.contactName, phone: input.phone, enableLogin: input.enableLogin };
}

/* ------------------------------ Invoices ------------------------------ */

interface RawInvoice extends Omit<Invoice, "status"> {
  state: string;
  outstanding: number | null;
}

function normalizeInvoice(o: Obj): RawInvoice {
  const nestedClient = pick(o, "client", "customer");
  const c: Obj = isObj(nestedClient) ? nestedClient : {};
  const total = asNumber(pick(o, "total", "total_amount", "grand_total", "amount"));
  const outstandingRaw = pick(o, "outstanding", "balance", "amount_due");
  const outstanding = outstandingRaw === undefined ? null : asNumber(outstandingRaw);
  const paidRaw = pick(o, "amount_paid", "paid_amount", "amountPaid");
  const amountPaid = outstanding !== null ? Math.max(0, round2(total - outstanding)) : asNumber(paidRaw);
  return {
    id: asString(pick(o, "invoice_id", "invoiceId", "id")),
    invoiceNumber: asString(pick(o, "invoice_number", "invoiceNumber", "number")),
    clientName: asString(pick(o, "client_name", "clientName", "customer_name")) || asString(pick(c, "name", "client_name")),
    clientEmail: asString(pick(o, "client_email", "email")) || asString(pick(c, "email")),
    issueDate: asDate(pick(o, "invoice_date", "issue_date", "issueDate", "date", "created_at")),
    dueDate: asDate(pick(o, "invoice_due", "due_date", "dueDate")),
    currency: asString(pick(o, "currency", "currency_code", "currencyCode"), "USD").toUpperCase(),
    total,
    amountPaid,
    outstanding,
    paymentLink: asString(pick(o, "payment_link", "paymentLink", "payment_url", "paymentUrl")),
    directLink: "",
    state: asString(pick(o, "status", "state")).toLowerCase(),
  };
}

function deriveStatus(inv: RawInvoice, paid: number): InvoiceStatus {
  if (/(archiv|cancel|void|delet)/.test(inv.state)) return "Archived";
  const settled = inv.total > 0 && (paid >= inv.total - 0.005 || (inv.outstanding !== null && inv.outstanding <= 0.005));
  if (settled) return "Paid";
  if (/paid/.test(inv.state) && !/unpaid/.test(inv.state)) return "Paid";
  if (/draft/.test(inv.state)) return "Draft";
  if (inv.dueDate && inv.dueDate < new Date().toISOString().slice(0, 10)) return "Overdue";
  return "Sent";
}

function normalizePayment(o: Obj): Payment {
  return {
    id: asString(pick(o, "paymentId", "payment_id", "id")),
    invoiceNumber: asString(pick(o, "invoice", "invoice_number", "invoiceNumber")),
    client: asString(pick(o, "client", "client_name")),
    email: asString(pick(o, "email")),
    amount: asNumber(pick(o, "amount", "paid_amount")),
    currency: asString(pick(o, "currency"), "USD").toUpperCase(),
    method: asString(pick(o, "paymentMethod", "payment_method", "method")),
    date: asDate(pick(o, "date", "payment_date", "created_at")),
  };
}

// GET /api/Payments?start&end
export async function listPayments(filters: ListPaymentsQuery): Promise<Payment[]> {
  const data = await request("GET", "/api/Payments", { query: { start: filters.from, end: filters.to } });
  return extractList(data)
    .map(normalizePayment)
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}

/** Sum of payments keyed by invoice number (Payments return the invoice NUMBER in `invoice`). */
async function loadPayments(): Promise<Map<string, number>> {
  const byNumber = new Map<string, number>();
  const data = await request("GET", "/api/Payments");
  for (const p of extractList(data)) {
    const num = asString(pick(p, "invoice", "invoice_number", "invoiceNumber"));
    if (!num) continue;
    byNumber.set(num, (byNumber.get(num) ?? 0) + asNumber(pick(p, "amount", "paid_amount")));
  }
  return byNumber;
}

// GET /api/Invoices filters: start, end, invoice_number, client_name
export async function listInvoices(filters: ListInvoicesQuery): Promise<Invoice[]> {
  const [invoiceData, payments] = await Promise.all([
    request("GET", "/api/Invoices", {
      query: {
        start: filters.from,
        end: filters.to,
        invoice_number: filters.invoiceNumber,
        client_name: filters.clientName,
      },
    }),
    // A payments outage must not take the whole invoice list down.
    loadPayments().catch((err: unknown) => {
      console.warn("[servicejoy] payments unavailable, using invoice-level balances:", err instanceof Error ? err.message : err);
      return new Map<string, number>();
    }),
  ]);

  return extractList(invoiceData)
    .map(normalizeInvoice)
    .map((raw): Invoice => {
      const paid = round2(Math.max(payments.get(raw.invoiceNumber) ?? 0, raw.amountPaid));
      const { state: _state, outstanding: _outstanding, ...rest } = raw;
      return { ...rest, amountPaid: paid, status: deriveStatus(raw, paid) };
    })
    .sort((a, b) => (b.issueDate || "").localeCompare(a.issueDate || ""));
}

// POST /api/Submission/SubmitInvoice: matches/creates the client by name, creates the invoice,
// emails the client's primary contact, and returns payment_link.
export async function submitInvoice(input: SendInvoiceInput): Promise<SendInvoiceResult> {
  const computed = round2(
    input.lineItems.reduce((sum, li) => {
      const net = round2(li.quantity * li.unitPrice);
      return sum + net + round2(net * (li.taxRate / 100));
    }, 0),
  );

  const person = splitName(input.client.name);
  const existingId = Number(input.client.id);

  const data = await request("POST", "/api/Submission/SubmitInvoice", {
    body: {
      client: {
        ...(Number.isInteger(existingId) && existingId > 0 ? { client_org_id: existingId } : {}),
        name: input.client.name,
        currency: input.currency,
        phone: input.client.phone || undefined,
        contacts: [
          {
            first_name: person.first,
            last_name: person.last || undefined,
            email: input.client.email,
            mobile_phone: input.client.phone || undefined,
            // Lets the client sign in to the Servicejoy client portal to view and pay invoices.
            ...(input.clientPortal ? { enable_login: true } : {}),
          },
        ],
      },
      invoice: {
        currency: input.currency,
        invoice_number: input.invoiceNumber || undefined,
        invoice_date: toServicejoyDate(input.issueDate),
        invoice_due: toServicejoyDate(input.dueDate),
        notes: input.notes || undefined,
        stripe: input.paymentMethods?.stripe ?? config.servicejoy.stripe,
        paypal: input.paymentMethods?.paypal ?? config.servicejoy.paypal,
        invoiceLines: input.lineItems.map((li) => ({
          item_title: li.description,
          cost: li.unitPrice,
          qty: li.quantity,
          ...(li.taxRate > 0 ? { tax1_rate: li.taxRate, tax1_name: "Tax" } : {}),
        })),
      },
    },
  });

  const root: Obj = isObj(data) ? data : {};
  const inv = pick(root, "invoice");
  const o: Obj = isObj(inv) ? { ...root, ...inv } : root;

  return {
    invoiceId: asString(pick(o, "invoice_id", "invoiceId", "id")),
    invoiceNumber: asString(pick(o, "invoice_number", "invoiceNumber", "number")) || input.invoiceNumber || "",
    paymentLink: asString(pick(root, "payment_link", "paymentLink", "payment_url")),
    directLink: "",
    clientPortal: input.clientPortal,
    emailedTo: input.client.email,
    currency: input.currency,
    total: asNumber(pick(o, "total"), computed) || computed,
  };
}

// POST /api/Invoices/ChangeInvoiceState: { invoice_number, state } where 0 = deleted, 1 = active, 2 = archived
export async function changeInvoiceState(invoiceNumber: string, input: ChangeStateInput): Promise<void> {
  const state = input.state === "archive" ? 2 : input.state === "delete" ? 0 : 1;
  await request("POST", "/api/Invoices/ChangeInvoiceState", {
    body: { invoice_number: invoiceNumber, state },
  });
}

/* ---------------------------- Diagnostics ---------------------------- */

export interface DiagnosticStep {
  name: string;
  ok: boolean;
  status?: number;
  count?: number;
  /** Field NAMES (never values) found on the first record, to verify mappings. */
  sampleFields?: string[];
  detail: string;
}

async function probe(name: string, path: string): Promise<DiagnosticStep> {
  try {
    const data = await request("GET", path);
    const list = extractList(data);
    return {
      name,
      ok: true,
      status: 200,
      count: list.length,
      sampleFields: list[0] ? Object.keys(list[0]).slice(0, 40) : [],
      detail: list.length ? `Received ${list.length} record(s).` : "Connected. No records returned (or an unrecognised response shape).",
    };
  } catch (err) {
    if (err instanceof ServicejoyError) return { name, ok: false, status: err.upstreamStatus, detail: err.message };
    return { name, ok: false, detail: err instanceof Error ? err.message : "Unknown error" };
  }
}

export async function runDiagnostics(): Promise<DiagnosticStep[]> {
  const steps: DiagnosticStep[] = [];
  try {
    await getAccessToken(true);
    steps.push({ name: "Authentication (/api/token)", ok: true, status: 200, detail: "Token issued. Client ID, secret and subdomain are valid." });
  } catch (err) {
    steps.push({
      name: "Authentication (/api/token)",
      ok: false,
      status: err instanceof ServicejoyError ? err.upstreamStatus : undefined,
      detail: err instanceof Error ? err.message : "Unknown error",
    });
    return steps; // nothing else can work without a token
  }
  steps.push(await probe("Clients (/api/Clients)", "/api/Clients"));
  steps.push(await probe("Invoices (/api/Invoices)", "/api/Invoices"));
  steps.push(await probe("Payments (/api/Payments)", "/api/Payments"));
  return steps;
}
