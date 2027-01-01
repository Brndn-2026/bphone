import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { DatabaseAdapter } from "../storage";
import { requireAccount, type AuthenticatedRequest } from "../middleware/auth";
import { AppService, AppServiceError } from "../services/appService";
import {
  appActionSchema,
  appManifestSchema,
  appPermissionIds,
  generatedAppDraftSchema
} from "../services/appManifest";
import {
  CopilotAppGenerationError,
  generateCopilotAppDraft
} from "../services/copilotAppGenerator";
import { uuidParam } from "./uuidParam";

const appInput = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).min(3).max(48),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(1).max(500),
  version: z.string().regex(/^\d+\.\d+\.\d+$/).max(32),
  manifest: appManifestSchema
}).strict();

export type AppDraftGenerator = (prompt: string, githubToken: string) => Promise<unknown>;

export function createAppRouter(
  db: DatabaseAdapter,
  generateDraft: AppDraftGenerator = generateCopilotAppDraft
): Router {
  const router = Router();
  const apps = new AppService(db);
  const appActionLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Too many app actions" })
  });
  const appGenerationLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: req => (req as AuthenticatedRequest).accountId!,
    handler: (_req, res) => res.status(429).json({ error: "Copilot draft limit reached. Try again later." })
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

  router.post("/generate", requireAccount(db), appGenerationLimit, async (req: AuthenticatedRequest, res, next) => {
    const token = req.header("x-github-copilot-token");
    if (!token || token.length > 4096 || /\s/.test(token)) {
      res.status(401).json({ error: "Connect GitHub to use Copilot app generation." });
      return;
    }
    const parsedPrompt = z.object({ prompt: z.string().trim().min(3).max(1200) }).strict()
      .safeParse(req.body);
    if (!parsedPrompt.success) {
      res.status(400).json({ error: "Describe the app in 3 to 1200 characters." });
      return;
    }
    try {
      const generated = await generateDraft(parsedPrompt.data.prompt, token);
      const parsedDraft = generatedAppDraftSchema.safeParse(generated);
      if (!parsedDraft.success) {
        res.status(502).json({ error: "Copilot returned an invalid app draft. Try refining your idea." });
        return;
      }
      const validatedApp = appInput.safeParse(parsedDraft.data);
      if (!validatedApp.success) {
        res.status(502).json({ error: "Copilot returned an invalid app draft. Try refining your idea." });
        return;
      }
      res.json({ app: validatedApp.data });
    } catch (error) {
      if (error instanceof CopilotAppGenerationError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      next(error);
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
