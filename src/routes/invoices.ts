import { Router } from "express";
import rateLimit from "express-rate-limit";
import { AppError, asyncHandler } from "../middleware/errors";
import { changeStateSchema, listInvoicesQuerySchema, sendInvoiceSchema } from "../schemas";
import { changeInvoiceState, listInvoices, submitInvoice } from "../services/servicejoyClient";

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
    res.json({ invoices: await listInvoices(filters) });
  }),
);

invoicesRouter.post(
  "/send",
  createLimiter,
  asyncHandler(async (req, res) => {
    const input = sendInvoiceSchema.parse(req.body);
    const result = await submitInvoice(input);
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
