import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { DatabaseAdapter } from "../storage";
import { requireAccount, type AuthenticatedRequest } from "../middleware/auth";
import { AppService, AppServiceError } from "../services/appService";
import { appActionSchema, appManifestSchema, appPermissionIds } from "../services/appManifest";
import { uuidParam } from "./uuidParam";

const appInput = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).min(3).max(48),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(1).max(500),
  version: z.string().regex(/^\d+\.\d+\.\d+$/).max(32),
  manifest: appManifestSchema
}).strict();

export function createAppRouter(db: DatabaseAdapter): Router {
  const router = Router();
  const apps = new AppService(db);
  const appActionLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Too many app actions" })
  });

  router.get("/", async (req, res, next) => {
    const parsedServerId = req.query.serverId === undefined
      ? undefined
      : z.string().uuid().safeParse(req.query.serverId);
    if (parsedServerId && !parsedServerId.success) {
      res.status(400).json({ error: "Valid serverId required" });
      return;
    }
    try {
      res.json({ apps: await apps.listPublished(parsedServerId?.data) });
    } catch (error) {
      handleAppError(error, res, next);
    }
  });

  router.get("/installed", requireAccount(db), async (req: AuthenticatedRequest, res, next) => {
    const parsedServerId = z.string().uuid().safeParse(req.query.serverId);
    if (!parsedServerId.success) {
      res.status(400).json({ error: "Valid serverId required" });
      return;
    }
    try {
      res.json({ apps: await apps.listInstalled(req.accountId!, parsedServerId.data) });
    } catch (error) {
      handleAppError(error, res, next);
    }
  });

  router.get("/mine", requireAccount(db), async (req: AuthenticatedRequest, res) => {
    res.json({ apps: await apps.listDeveloperApps(req.accountId!) });
  });

  router.post("/", requireAccount(db), async (req: AuthenticatedRequest, res, next) => {
    const parsed = appInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid app manifest", details: parsed.error.flatten() });
      return;
    }
    try {
      res.status(201).json({ app: await apps.create(req.accountId!, parsed.data) });
    } catch (error) {
      handleAppError(error, res, next);
    }
  });

  router.put("/:appId", requireAccount(db), async (req: AuthenticatedRequest, res, next) => {
    const appId = uuidParam(req, res, "appId", "App not found");
    if (!appId) return;
    const parsed = appInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid app manifest", details: parsed.error.flatten() });
      return;
    }
    try {
      res.json({ app: await apps.update(req.accountId!, appId, parsed.data) });
    } catch (error) {
      handleAppError(error, res, next);
    }
  });

  router.post("/:appId/publish", requireAccount(db), async (req: AuthenticatedRequest, res, next) => {
    const appId = uuidParam(req, res, "appId", "App not found");
    if (!appId) return;
    const parsed = z.object({ serverId: z.string().uuid() }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choose an eligible server before publishing." });
      return;
    }
    try {
      res.json({ app: await apps.publish(req.accountId!, appId, parsed.data.serverId) });
    } catch (error) {
      handleAppError(error, res, next);
    }
  });

  router.post("/:appId/install", requireAccount(db), async (req: AuthenticatedRequest, res, next) => {
    const appId = uuidParam(req, res, "appId", "Published app not found");
    if (!appId) return;
    const parsed = z.object({
      serverId: z.string().uuid(),
      permissions: z.array(z.enum(appPermissionIds)).max(appPermissionIds.length).default([])
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid app installation request" });
      return;
    }
    try {
      res.json(await apps.install(
        req.accountId!,
        appId,
        parsed.data.serverId,
        parsed.data.permissions
      ));
    } catch (error) {
      handleAppError(error, res, next);
    }
  });

  router.post("/:appId/actions", requireAccount(db), appActionLimit, async (req: AuthenticatedRequest, res, next) => {
    const appId = uuidParam(req, res, "appId", "App not found");
    if (!appId) return;
    const parsed = appActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid app action", details: parsed.error.flatten() });
      return;
    }
    try {
      res.json({ result: await apps.runAction(req.accountId!, appId, parsed.data) });
    } catch (error) {
      handleAppError(error, res, next);
    }
  });

  router.delete("/:appId/install", requireAccount(db), async (req: AuthenticatedRequest, res, next) => {
    const appId = uuidParam(req, res, "appId", "App not found");
    if (!appId) return;
    try {
      res.json(await apps.uninstall(req.accountId!, appId));
    } catch (error) {
      handleAppError(error, res, next);
    }
  });

  return router;
}

function handleAppError(
  error: unknown,
  res: import("express").Response,
  next: import("express").NextFunction
) {
  if (error instanceof AppServiceError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  next(error);
}
