import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { ZodError } from "zod";
import { config } from "../config";

export class AppError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = "app_error",
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export class ServicejoyError extends Error {
  constructor(
    public readonly upstreamStatus: number,
    message: string,
    public readonly upstreamBody?: unknown,
  ) {
    super(message);
    this.name = "ServicejoyError";
  }
}

/** Wraps async handlers so rejected promises reach the error middleware (Express 4). */
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

export const notFound: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: "not_found", message: `Route ${req.method} ${req.path} not found` } });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "validation_error",
        message: "Please fix the highlighted fields.",
        details: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
      },
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }

  if (err instanceof ServicejoyError) {
    const s = err.upstreamStatus;
    // Credential problems are our configuration issue: never blame the end user.
    if (s === 401 || s === 403) {
      console.error("[servicejoy] auth rejected:", s, err.message);
      res.status(502).json({
        error: { code: "upstream_auth", message: "The invoicing service rejected our credentials. Contact the administrator." },
      });
      return;
    }
    const status = s >= 400 && s < 500 ? (s === 404 ? 404 : 422) : 502;
    console.error("[servicejoy] error:", s, err.message, JSON.stringify(err.upstreamBody ?? null).slice(0, 500));
    res.status(status).json({ error: { code: "upstream_error", message: err.message } });
    return;
  }

  // Network failures / timeouts when calling Servicejoy
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError" || err.message === "fetch failed")) {
    console.error("[servicejoy] unreachable:", err.name, err.message);
    res.status(502).json({ error: { code: "upstream_unreachable", message: "Could not reach the invoicing service. Please try again shortly." } });
    return;
  }

  // Malformed JSON bodies from express.json()
  if (isBodyParserError(err)) {
    res.status(400).json({ error: { code: "bad_json", message: "Request body is not valid JSON." } });
    return;
  }

  if (err instanceof Error && err.message.startsWith("CORS:")) {
    res.status(403).json({ error: { code: "cors", message: "Origin not allowed." } });
    return;
  }

  console.error("[unhandled]", err);
  res.status(500).json({
    error: { code: "internal_error", message: "Something went wrong on our side. Please try again." },
    ...(config.isProd ? {} : { debug: err instanceof Error ? err.message : String(err) }),
  });
};

function isBodyParserError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { type?: string }).type === "entity.parse.failed";
}
