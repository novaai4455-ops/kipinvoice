import { Router } from "express";
import rateLimit from "express-rate-limit";
import { AppError, asyncHandler } from "../middleware/errors";
import { clearDataSchema } from "../schemas";
import { backupToNeon, clearSavedData, dataStatus, persistenceEnabled, restoreFromNeon } from "../services/persistence";

export const dataRouter = Router();

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many requests. Please wait a minute." } },
});

const needDb = () => {
  if (!persistenceEnabled()) throw new AppError(409, "No database is connected. Set DATABASE_URL on the server.", "no_database");
};

dataRouter.get("/status", asyncHandler(async (_req, res) => res.json(await dataStatus())));

dataRouter.post("/backup", limiter, asyncHandler(async (_req, res) => {
  needDb();
  await backupToNeon();
  res.json(await dataStatus());
}));

dataRouter.post("/restore", limiter, asyncHandler(async (_req, res) => {
  needDb();
  await restoreFromNeon(true);
  res.json(await dataStatus());
}));

dataRouter.delete("/", limiter, asyncHandler(async (req, res) => {
  clearDataSchema.parse(req.body);
  await clearSavedData();
  res.json(await dataStatus());
}));
