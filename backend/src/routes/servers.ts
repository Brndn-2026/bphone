import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { DatabaseAdapter } from "../storage";
import { ServerService } from "../services/serverService";
import { IdentityLinkService } from "../services/identityLinkService";
import { requireAccount, requireServerCredential, type AuthenticatedRequest } from "../middleware/auth";
import { uuidParam } from "./uuidParam";

export function createServerRouter(db: DatabaseAdapter): Router {
  const router = Router();
  const servers = new ServerService(db);
  const identities = new IdentityLinkService(db);
  const identityChallengeLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Too many identity link challenges" })
  });

  router.get("/", async (_req, res) => {
    res.json({ servers: await servers.listPublicServers() });
  });

  router.get("/mine", requireAccount(db), async (req: AuthenticatedRequest, res) => {
    res.json({ servers: await servers.listOwned(req.accountId!) });
  });

  router.put("/:serverId/app-policy", requireAccount(db), async (req: AuthenticatedRequest, res) => {
    const serverId = uuidParam(req, res, "serverId", "Server not found");
    if (!serverId) return;
    const parsed = z.object({
      allowCustomAppInstalls: z.boolean(),
      allowCustomAppPublishing: z.boolean()
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid custom app policy", details: parsed.error.flatten() });
      return;
    }
    const server = await servers.updateAppPolicy(req.accountId!, serverId, parsed.data);
    if (!server) {
      res.status(404).json({ error: "Server not found" });
      return;
    }
    res.json({ server });
  });

  router.get("/:serverId/info", async (req, res) => {
    const serverId = uuidParam(req, res, "serverId", "Active server not found");
    if (!serverId) return;
    const info = await servers.getPublicInfo(serverId);
    if (!info) {
      res.status(404).json({ error: "Active server not found" });
      return;
    }
    res.json({ server: info });
  });

  router.post("/register", requireAccount(db), async (req: AuthenticatedRequest, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(100),
      publicKey: z.string().trim().min(20).max(4096)
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid server registration", details: parsed.error.flatten() });
      return;
    }
    const result = await servers.register(parsed.data.name, parsed.data.publicKey, req.accountId);
    res.status(201).json(result);
  });

  router.post("/:serverId/activate", requireServerCredential(db, true), async (req, res) => {
    if ((req as AuthenticatedRequest).serverId !== String(req.params.serverId)) {
      res.status(403).json({ error: "Credential does not belong to this server" });
      return;
    }
    await servers.activate(String(req.params.serverId));
    res.json({ active: true });
  });

  router.post("/:serverId/heartbeat", requireServerCredential(db), async (req, res) => {
    if ((req as AuthenticatedRequest).serverId !== String(req.params.serverId)) {
      res.status(403).json({ error: "Credential does not belong to this server" });
      return;
    }
    await servers.heartbeat(String(req.params.serverId));
    res.json({ ok: true });
  });

  router.post("/:serverId/info", requireServerCredential(db), async (req, res) => {
    const serverId = String(req.params.serverId);
    if ((req as AuthenticatedRequest).serverId !== serverId) {
      res.status(403).json({ error: "Credential does not belong to this server" });
      return;
    }
    const parsed = z.object({
      playerCount: z.number().int().min(0).max(10000),
      maxPlayers: z.number().int().min(0).max(10000),
      gameVersion: z.string().trim().min(1).max(64),
      motd: z.string().max(255),
      worlds: z.array(z.string().trim().min(1).max(64)).max(20)
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid server information", details: parsed.error.flatten() });
      return;
    }
    const updated = await servers.updatePublicInfo(serverId, parsed.data);
    if (!updated) {
      res.status(403).json({ error: "Server is not active" });
      return;
    }
    res.json({ ok: true });
  });

  router.post("/:serverId/identity-challenges", identityChallengeLimit, requireServerCredential(db), async (req, res) => {
    const serverId = String(req.params.serverId);
    if ((req as AuthenticatedRequest).serverId !== serverId) {
      res.status(403).json({ error: "Credential does not belong to this server" });
      return;
    }
    const parsed = z.object({
      minecraftUuid: z.string().uuid(),
      minecraftName: z.string().regex(/^[A-Za-z0-9_]{3,16}$/)
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid Minecraft UUID and username required" });
      return;
    }
    res.status(201).json(await identities.createChallenge(
      serverId,
      parsed.data.minecraftUuid.toLowerCase(),
      parsed.data.minecraftName
    ));
  });

  return router;
}
