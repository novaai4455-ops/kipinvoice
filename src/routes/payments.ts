import { Router } from "express";
import { asyncHandler } from "../middleware/errors";
import { listPaymentsQuerySchema } from "../schemas";
import { listPayments } from "../services/servicejoyClient";

export const paymentsRouter = Router();

paymentsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const filters = listPaymentsQuerySchema.parse(req.query);
    res.json({ payments: await listPayments(filters) });
  }),
);
