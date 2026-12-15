import { Router } from "express";
import { asyncHandler } from "../middleware/errors";
import { createClientSchema } from "../schemas";
import { loadWithFallback } from "../services/persistence";
import { createClient, listClients } from "../services/servicejoyClient";
import type { Client } from "../types";

export const clientsRouter = Router();

clientsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const { items, stale, syncedAt } = await loadWithFallback<Client>("clients", listClients, true);
    res.json({ clients: items, stale, syncedAt });
  }),
);

clientsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const input = createClientSchema.parse(req.body);
    res.status(201).json({ client: await createClient(input) });
  }),
);
