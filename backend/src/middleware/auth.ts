import type { Request, RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config";
import type { DatabaseAdapter } from "../storage";
import { ServerService } from "../services/serverService";
import type { User } from "@supabase/supabase-js";
import { getSupabaseUser, verifySupabaseAccessToken } from "../services/supabaseAuthService";

export interface AuthenticatedRequest extends Request {
  accountId?: string;
  sessionId?: string;
  serverId?: string;
  supabaseUserId?: string;
  supabaseUser?: User;
}

export function requireAccount(db: DatabaseAdapter): RequestHandler {
  return async (req: AuthenticatedRequest, res, next) => {
    const header = req.header("authorization");
    if (!header?.startsWith("Bearer ")) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const token = header.slice(7);
    const decoded = jwt.decode(token);
    const hasBPhoneSession = decoded && typeof decoded === "object" && "sid" in decoded;
    try {
      if (hasBPhoneSession) {
        let payload: jwt.JwtPayload;
        try {
          payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
        } catch {
          res.status(401).json({ error: "Invalid or expired access token" });
          return;
        }
        if (!payload.sub || !payload.sid) {
          res.status(401).json({ error: "Invalid or expired access token" });
          return;
        }
        const session = await db.get(`
          SELECT id FROM sessions
          WHERE id = ? AND account_id = ? AND revoked_at IS NULL AND expires_at > ?
        `, payload.sid, payload.sub, new Date().toISOString());
        if (!session) {
          res.status(401).json({ error: "Invalid or expired access token" });
          return;
        }
        req.accountId = payload.sub;
        req.sessionId = payload.sid;
        next();
        return;
      }

      const claims = await verifySupabaseAccessToken(token);
      if (!claims) {
        res.status(401).json({ error: "Invalid or expired access token" });
        return;
      }
      const account = await db.get<{ id: string }>(
        "SELECT id FROM accounts WHERE supabase_user_id = ?",
        claims.sub
      );
      if (!account) {
        res.status(403).json({ error: "Complete BPhone website account setup first." });
        return;
      }
      req.accountId = account.id;
      req.supabaseUserId = claims.sub;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireSupabaseUser(): RequestHandler {
  return async (req: AuthenticatedRequest, res, next) => {
    const header = req.header("authorization");
    if (!header?.startsWith("Bearer ")) {
      res.status(401).json({ error: "Supabase sign-in required" });
      return;
    }
    const token = header.slice(7);
    try {
      const claims = await verifySupabaseAccessToken(token);
      if (!claims || typeof claims.sub !== "string") {
        res.status(401).json({ error: "Invalid or expired Supabase session" });
        return;
      }
      const user = await getSupabaseUser(token);
      if (!user || user.id !== claims.sub) {
        res.status(401).json({ error: "Invalid or expired Supabase session" });
        return;
      }
      req.supabaseUserId = user.id;
      req.supabaseUser = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireWebsiteAccount(db: DatabaseAdapter): RequestHandler {
  const requireLegacyOrSupabaseAccount = requireAccount(db);
  return (req: AuthenticatedRequest, res, next) => {
    requireLegacyOrSupabaseAccount(req, res, (error?: unknown) => {
      if (error) {
        next(error);
        return;
      }
      if (!req.supabaseUserId) {
        res.status(401).json({ error: "Supabase website sign-in required" });
        return;
      }
      next();
    });
  };
}

export function requireServerCredential(db: DatabaseAdapter, allowPending = false): RequestHandler {
  return async (req, res, next) => {
    const credential = req.header("x-bphone-server-credential");
    if (!credential) {
      res.status(401).json({ error: "Server credential required" });
      return;
    }
    try {
      const server = await new ServerService(db).authenticate(credential, allowPending);
      if (!server) {
        res.status(401).json({ error: "Invalid server credential" });
        return;
      }
      (req as AuthenticatedRequest).serverId = server.id;
      next();
    } catch (error) {
      next(error);
    }
  };
}
