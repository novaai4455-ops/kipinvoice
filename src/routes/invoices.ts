import { Router } from "express";
import rateLimit from "express-rate-limit";
import { AppError, asyncHandler } from "../middleware/errors";
import { changeStateSchema, listInvoicesQuerySchema, sendInvoiceSchema } from "../schemas";
import { applyLinks, loadWithFallback, saveLink, setPref } from "../services/persistence";
import { changeInvoiceState, listInvoices, submitInvoice } from "../services/servicejoyClient";
import type { Invoice } from "../types";
import { buildDirectPaypalLink } from "../utils/paypal";

export const invoicesRouter = Router();

const createLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many invoice requests. Please wait a few minutes." } },
});

invoicesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const filters = listInvoicesQuerySchema.parse(req.query);
    const cacheable = !filters.from && !filters.to && !filters.invoiceNumber && !filters.clientName;
    const { items, stale, syncedAt } = await loadWithFallback<Invoice>("invoices", () => listInvoices(filters), cacheable);
    res.json({ invoices: applyLinks(items), stale, syncedAt });
  }),
);

invoicesRouter.post(
  "/send",
  createLimiter,
  asyncHandler(async (req, res) => {
    const input = sendInvoiceSchema.parse(req.body);
    const created = await submitInvoice(input);
    const directLink = input.paypalAccount
      ? buildDirectPaypalLink(input.paypalAccount, created.total, created.currency, created.invoiceNumber)
      : "";
    const result = { ...created, directLink };

    // Keep the share links so they can be copied again later (stored in Neon when configured).
    await saveLink({
      invoiceNumber: result.invoiceNumber,
      invoiceId: result.invoiceId,
      clientName: input.client.name,
      clientEmail: input.client.email,
      currency: result.currency,
      total: result.total,
      paymentLink: result.paymentLink,
      directLink,
    });
    if (input.paypalAccount) await setPref("paypalAccount", input.paypalAccount);

    res.status(201).json({ result });
  }),
);

invoicesRouter.patch(
  "/:invoiceNumber/state",
  createLimiter,
  asyncHandler(async (req, res) => {
    const invoiceNumber = String(req.params.invoiceNumber ?? "").trim();
    if (!invoiceNumber || invoiceNumber.length > 100) throw new AppError(400, "Invalid invoice number", "bad_invoice_number");
    const input = changeStateSchema.parse(req.body);
    await changeInvoiceState(invoiceNumber, input);
    res.json({ ok: true });
  }),
);
