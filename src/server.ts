import cors from "cors";
import express, { type Request } from "express";
import fs from "fs";
import helmet from "helmet";
import path from "path";
import { config } from "./config";
import { errorHandler, notFound } from "./middleware/errors";
import { requireAuth } from "./middleware/auth";
import { authRouter } from "./routes/auth";
import { clientsRouter } from "./routes/clients";
import { dataRouter } from "./routes/data";
import { invoicesRouter } from "./routes/invoices";
import { paymentsRouter } from "./routes/payments";
import { startSync, stopSync } from "./services/persistence";

const app = express();

// Render terminates TLS at a proxy; needed for correct client IPs in rate limiting.
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(helmet());
// Allow: server-to-server calls (no Origin), this service's own origin (the /admin panel),
// FRONTEND_URL (Vercel) and localhost dev servers.
app.use(
  cors((req, cb) => {
    const origin = req.headers.origin;
    const self = `${(req as Request).protocol}://${req.headers.host}`.toLowerCase();
    const ok = !origin || origin.toLowerCase() === self || config.allowedOrigins.includes(origin);
    cb(ok ? null : new Error("CORS: origin not allowed"), {
      origin: ok,
      methods: ["GET", "POST", "PATCH", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Accept", "Authorization"],
      maxAge: 600,
    });
  }),
);
app.use(express.json({ limit: "100kb" }));

const PUBLIC_DIR = path.resolve(__dirname, "..", "public");
const ADMIN_DIR = path.join(PUBLIC_DIR, "admin");

function adminStatus() {
  const indexPresent = fs.existsSync(path.join(ADMIN_DIR, "index.html"));
  let assets: string[] = [];
  try {
    assets = fs.readdirSync(path.join(ADMIN_DIR, "assets"));
  } catch {
    assets = [];
  }
  return { indexPresent, assets };
}

app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString(), admin: adminStatus() });
});

app.use("/api/auth", authRouter);
app.use("/api/clients", requireAuth, clientsRouter);
app.use("/api/payments", requireAuth, paymentsRouter);
app.use("/api/data", requireAuth, dataRouter);
app.use("/api/invoices", requireAuth, invoicesRouter);

// Admin panel: pre-built files in backend/public/admin, served at /admin/ and also at the site root.
// Assets use relative URLs, so the same build works at both addresses.
const noCacheHtml = { setHeaders: (res: express.Response, file: string) => { if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-cache"); } };
app.use("/admin", express.static(ADMIN_DIR, noCacheHtml));
app.use(express.static(ADMIN_DIR, { ...noCacheHtml, index: "index.html" }));

app.use(notFound);
app.use(errorHandler);

const adminInfo = adminStatus();
if (!adminInfo.indexPresent) {
  console.warn(`[admin] ${ADMIN_DIR}/index.html not found. Upload backend/public/admin with the backend.`);
}

const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(`API listening on 0.0.0.0:${config.port} (${config.nodeEnv})`);
  void startSync(); // restore from Neon, then back up every 3 min / restore every 4 min
});

function shutdown(signal: string) {
  console.log(`${signal} received, closing server`);
  void stopSync();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
