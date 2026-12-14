import { Router } from "express";
import { asyncHandler } from "../middleware/errors";
import { createClientSchema } from "../schemas";
import { createClient, listClients } from "../services/servicejoyClient";

export const clientsRouter = Router();

clientsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json({ clients: await listClients() });
  }),
);

clientsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const input = createClientSchema.parse(req.body);
    res.status(201).json({ client: await createClient(input) });
  }),
);
