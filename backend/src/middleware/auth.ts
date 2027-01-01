import type { Request, RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config";
import type { SqliteDatabase } from "../database";
import { ServerService } from "../services/serverService";

export interface AuthenticatedRequest extends Request {
  accountId?: string;
  sessionId?: string;
  serverId?: string;
}

export function requireAccount(db: SqliteDatabase): RequestHandler {
  return (req: AuthenticatedRequest, res, next) => {
    const header = req.header("authorization");
    if (!header?.startsWith("Bearer ")) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    try {
      const payload = jwt.verify(header.slice(7), config.jwtSecret) as jwt.JwtPayload;
      if (!payload.sub || !payload.sid) throw new Error("Invalid token");
      const session = db.prepare(`
        SELECT id FROM sessions
        WHERE id = ? AND account_id = ? AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP
      `).get(payload.sid, payload.sub);
      if (!session) throw new Error("Session is revoked or expired");
      req.accountId = payload.sub;
      req.sessionId = payload.sid;
      next();
    } catch {
      res.status(401).json({ error: "Invalid or expired access token" });
    }
  };
}

export function requireServerCredential(db: SqliteDatabase, allowPending = false): RequestHandler {
  return (req, res, next) => {
    const credential = req.header("x-bphone-server-credential");
    if (!credential) {
      res.status(401).json({ error: "Server credential required" });
      return;
    }
    const server = new ServerService(db).authenticate(credential, allowPending);
    if (!server) {
      res.status(401).json({ error: "Invalid server credential" });
      return;
    }
    (req as AuthenticatedRequest).serverId = server.id;
    next();
  };
}
