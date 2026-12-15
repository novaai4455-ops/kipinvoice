import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { asyncHandler } from "../middleware/errors";
import { requireAuth } from "../middleware/auth";
import { config } from "../config";
import { getPref } from "../services/persistence";
import { checkCredentials, issueToken } from "../services/session";
import { runDiagnostics } from "../services/servicejoyClient";

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many sign-in attempts. Try again in 15 minutes." } },
});

const loginSchema = z.object({
  username: z.string().trim().min(1, "Enter your username").max(100),
  password: z.string().min(1, "Enter your password").max(200),
});

authRouter.post(
  "/login",
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { username, password } = loginSchema.parse(req.body);
    if (!checkCredentials(username, password)) {
      res.status(401).json({ error: { code: "bad_credentials", message: "Incorrect username or password." } });
      return;
    }
    const { token, expiresAt } = issueToken(username);
    res.json({ token, expiresAt, username });
  }),
);

authRouter.get("/me", requireAuth, (_req, res) => {
  res.json({ ok: true });
});

// Verifies the Servicejoy connection step by step (token, clients, invoices, payments).
authRouter.get(
  "/diagnostics",
  requireAuth,
  asyncHandler(async (_req, res) => {
    res.json({ steps: await runDiagnostics() });
  }),
);

// Defaults the UI needs (which online payment methods are switched on by default).
authRouter.get("/settings", requireAuth, (_req, res) => {
  res.json({
    payments: { paypal: config.servicejoy.paypal, stripe: config.servicejoy.stripe },
    servicejoyUrl: config.servicejoy.baseUrl,
    paypalAccount: getPref("paypalAccount"),
  });
});
