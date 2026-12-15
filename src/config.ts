import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().positive().default(10000),
  FRONTEND_URL: z.string().default(""),
  // Provide either SERVICEJOY_BASE_URL (e.g. https://acme.servicejoy.com) or SERVICEJOY_SUBDOMAIN (e.g. acme).
  SERVICEJOY_BASE_URL: z.string().trim().optional(),
  SERVICEJOY_SUBDOMAIN: z.string().trim().optional(),
  SERVICEJOY_CLIENT_ID: z.string().trim().min(1, "SERVICEJOY_CLIENT_ID is required"),
  SERVICEJOY_CLIENT_SECRET: z.string().trim().min(1, "SERVICEJOY_CLIENT_SECRET is required"),
  SERVICEJOY_ENABLE_STRIPE: z.string().optional(),
  SERVICEJOY_ENABLE_PAYPAL: z.string().optional(),
  DATABASE_URL: z.string().trim().optional(),
  BACKUP_INTERVAL_MIN: z.coerce.number().min(1).max(60).default(3),
  RESTORE_INTERVAL_MIN: z.coerce.number().min(1).max(60).default(4),
  ADMIN_USERNAME: z.string().trim().min(3, "ADMIN_USERNAME must be at least 3 characters").default("admin"),
  ADMIN_PASSWORD: z.string().min(10, "ADMIN_PASSWORD must be at least 10 characters"),
  SESSION_SECRET: z.string().min(24, "SESSION_SECRET must be at least 24 characters (use a long random string)"),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
  console.error(`Invalid environment configuration:\n${lines.join("\n")}`);
  console.error("Set these in the Render dashboard (Environment tab) or in backend/.env locally.");
  process.exit(1);
}

const env = parsed.data;

if (!env.SERVICEJOY_BASE_URL && !env.SERVICEJOY_SUBDOMAIN) {
  console.error("Invalid environment configuration:\n  - SERVICEJOY_BASE_URL (or SERVICEJOY_SUBDOMAIN) is required");
  process.exit(1);
}

/** Accepts "acme", "acme.servicejoy.com" or "https://acme.servicejoy.com/" and returns "acme". */
function normalizeSubdomain(value: string): string {
  return value
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/\.servicejoy\.com$/i, "")
    .trim();
}

const stripSlash = (s: string) => s.trim().replace(/\/+$/, "");

export const config = {
  nodeEnv: env.NODE_ENV,
  isProd: env.NODE_ENV === "production",
  port: env.PORT,
  servicejoy: {
    baseUrl: `https://${normalizeSubdomain(env.SERVICEJOY_BASE_URL || env.SERVICEJOY_SUBDOMAIN || "")}.servicejoy.com`,
    clientId: env.SERVICEJOY_CLIENT_ID,
    clientSecret: env.SERVICEJOY_CLIENT_SECRET,
    // Show the "pay online" buttons on invoices. Requires the gateway to be connected in Servicejoy.
    stripe: (env.SERVICEJOY_ENABLE_STRIPE ?? "true").toLowerCase() !== "false",
    paypal: (env.SERVICEJOY_ENABLE_PAYPAL ?? "false").toLowerCase() === "true",
  },
  database: { url: env.DATABASE_URL ?? "" },
  sync: { backupMin: env.BACKUP_INTERVAL_MIN, restoreMin: env.RESTORE_INTERVAL_MIN },
  admin: {
    username: env.ADMIN_USERNAME,
    password: env.ADMIN_PASSWORD,
    sessionSecret: env.SESSION_SECRET,
  },
  allowedOrigins: [
    ...env.FRONTEND_URL.split(",").map(stripSlash).filter(Boolean),
    "http://localhost:3000",
    "http://localhost:5173",
  ],
} as const;
