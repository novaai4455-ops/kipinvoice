import cors from "cors";
import express from "express";
import helmet from "helmet";
import path from "path";
import { config } from "./config";
import { errorHandler, notFound } from "./middleware/errors";
import { requireAuth } from "./middleware/auth";
import { authRouter } from "./routes/auth";
import { clientsRouter } from "./routes/clients";
import { invoicesRouter } from "./routes/invoices";

const app = express();

// Render terminates TLS at a proxy; needed for correct client IPs in rate limiting.
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(helmet());
app.use(
  cors({
    origin(origin, cb) {
      // No Origin header = server-to-server / health checks / curl.
      if (!origin || config.allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error("CORS: origin not allowed"));
    },
    methods: ["GET", "POST", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Accept", "Authorization"],
    maxAge: 600,
  }),
);
app.use(express.json({ limit: "100kb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/auth", authRouter);
app.use("/api/clients", requireAuth, clientsRouter);
app.use("/api/invoices", requireAuth, invoicesRouter);

// Admin panel: static files in backend/public (served at /admin/). dist/server.js -> ../public
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");
app.use(express.static(PUBLIC_DIR));
app.get("/", (_req, res) => res.redirect("/admin/"));

app.use(notFound);
app.use(errorHandler);

const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(`API listening on 0.0.0.0:${config.port} (${config.nodeEnv})`);
});

function shutdown(signal: string) {
  console.log(`${signal} received, closing server`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
