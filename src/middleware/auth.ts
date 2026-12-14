import type { RequestHandler } from "express";
import { verifyToken } from "../services/session";

export const requireAuth: RequestHandler = (req, res, next) => {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || !verifyToken(token)) {
    res.status(401).json({ error: { code: "unauthorized", message: "Please sign in to continue." } });
    return;
  }
  next();
};
