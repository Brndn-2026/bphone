import { Router } from "express";
import { z } from "zod";
import type { SqliteDatabase } from "../database";
import { ServerService } from "../services/serverService";
import { requireAccount, requireServerCredential, type AuthenticatedRequest } from "../middleware/auth";

export function createServerRouter(db: SqliteDatabase): Router {
  const router = Router();
  const servers = new ServerService(db);

  router.post("/register", requireAccount(db), (req: AuthenticatedRequest, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(100),
      publicKey: z.string().trim().min(20).max(4096)
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid server registration", details: parsed.error.flatten() });
      return;
    }
    const result = servers.register(parsed.data.name, parsed.data.publicKey, req.accountId);
    res.status(201).json(result);
  });

  router.post("/:serverId/activate", requireServerCredential(db, true), (req, res) => {
    if ((req as AuthenticatedRequest).serverId !== String(req.params.serverId)) {
      res.status(403).json({ error: "Credential does not belong to this server" });
      return;
    }
    servers.activate(String(req.params.serverId));
    res.json({ active: true });
  });

  router.post("/:serverId/heartbeat", requireServerCredential(db), (req, res) => {
    if ((req as AuthenticatedRequest).serverId !== String(req.params.serverId)) {
      res.status(403).json({ error: "Credential does not belong to this server" });
      return;
    }
    servers.heartbeat(String(req.params.serverId));
    res.json({ ok: true });
  });

  return router;
}
