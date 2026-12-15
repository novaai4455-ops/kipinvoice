import { Router } from "express";
import { asyncHandler } from "../middleware/errors";
import { listPaymentsQuerySchema } from "../schemas";
import { loadWithFallback } from "../services/persistence";
import { listPayments } from "../services/servicejoyClient";
import type { Payment } from "../types";

export const paymentsRouter = Router();

paymentsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const filters = listPaymentsQuerySchema.parse(req.query);
    const cacheable = !filters.from && !filters.to;
    const { items, stale, syncedAt } = await loadWithFallback<Payment>("payments", () => listPayments(filters), cacheable);
    res.json({ payments: items, stale, syncedAt });
  }),
);
