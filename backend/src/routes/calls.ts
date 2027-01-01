import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { DatabaseAdapter } from "../storage";
import { requireAccount, type AuthenticatedRequest } from "../middleware/auth";
import { CallService, CallServiceError } from "../services/callService";
import { uuidParam } from "./uuidParam";

const clientIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);

export function createCapabilityRouter(db: DatabaseAdapter): Router {
  const router = Router();
  const calls = new CallService(db);
  router.use(requireAccount(db));

  router.post("/", async (req: AuthenticatedRequest, res, next) => {
    const parsed = z.object({
      clientId: clientIdSchema,
      clientType: z.enum(["eaglercraft", "neoforge", "web", "paper"]),
      clientVersion: z.string().trim().min(1).max(32),
      features: z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)).max(64)
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid client capabilities", details: parsed.error.flatten() });
      return;
    }
    try {
      res.json(await calls.registerCapabilities(req.accountId!, parsed.data));
    } catch (error) {
      next(error);
    }
  });

  router.post("/negotiate", async (req: AuthenticatedRequest, res, next) => {
    const parsed = z.object({
      clientId: clientIdSchema,
      peerAccountId: z.string().uuid()
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid client and peer account IDs required" });
      return;
    }
    try {
      res.json(await calls.negotiate(req.accountId!, parsed.data.peerAccountId, parsed.data.clientId));
    } catch (error) {
      handleCallError(error, res, next);
    }
  });

  return router;
}

export function createCallRouter(db: DatabaseAdapter): Router {
  const router = Router();
  const calls = new CallService(db);
  const createLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Too many call requests" })
  });
  router.use(requireAccount(db));

  router.get("/", async (req: AuthenticatedRequest, res) => {
    res.json({ calls: await calls.list(req.accountId!) });
  });

  router.post("/", createLimit, async (req: AuthenticatedRequest, res, next) => {
    const parsed = z.object({
      recipientAccountId: z.string().uuid(),
      clientId: clientIdSchema,
      callType: z.enum(["audio", "video"]),
      offerSdp: z.string().min(1).max(65536)
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid call offer", details: parsed.error.flatten() });
      return;
    }
    try {
      res.status(201).json({ call: await calls.create(req.accountId!, parsed.data) });
    } catch (error) {
      handleCallError(error, res, next);
    }
  });

  router.post("/:callId/answer", async (req: AuthenticatedRequest, res, next) => {
    const callId = uuidParam(req, res, "callId", "Call not found");
    if (!callId) return;
    const parsed = z.object({
      accepted: z.boolean(),
      clientId: clientIdSchema.optional(),
      answerSdp: z.string().min(1).max(65536).optional()
    }).strict().refine(value =>
      !value.accepted || (Boolean(value.clientId) && Boolean(value.answerSdp)),
    { message: "Accepted calls require clientId and answerSdp" }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid call answer", details: parsed.error.flatten() });
      return;
    }
    try {
      res.json({
        call: await calls.answer(
          req.accountId!,
          callId,
          parsed.data.accepted,
          parsed.data.answerSdp,
          parsed.data.clientId
        )
      });
    } catch (error) {
      handleCallError(error, res, next);
    }
  });

  router.post("/:callId/candidates", async (req: AuthenticatedRequest, res, next) => {
    const callId = uuidParam(req, res, "callId", "Call not found");
    if (!callId) return;
    const parsed = z.object({
      candidate: z.string().min(1).max(4096),
      sdpMid: z.string().max(128).optional(),
      sdpMLineIndex: z.number().int().min(0).max(65535).optional()
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid ICE candidate", details: parsed.error.flatten() });
      return;
    }
    try {
      res.status(201).json(await calls.addIceCandidate(
        req.accountId!,
        callId,
        parsed.data
      ));
    } catch (error) {
      handleCallError(error, res, next);
    }
  });

  router.get("/:callId/candidates", async (req: AuthenticatedRequest, res, next) => {
    const callId = uuidParam(req, res, "callId", "Call not found");
    if (!callId) return;
    const afterId = req.query.after === undefined ? 0 : Number(req.query.after);
    if (!Number.isSafeInteger(afterId) || afterId < 0) {
      res.status(400).json({ error: "after must be a non-negative signal ID" });
      return;
    }
    try {
      res.json({
        candidates: await calls.listIceCandidates(
          req.accountId!,
          callId,
          afterId
        )
      });
    } catch (error) {
      handleCallError(error, res, next);
    }
  });

  router.post("/:callId/end", async (req: AuthenticatedRequest, res, next) => {
    const callId = uuidParam(req, res, "callId", "Call not found");
    if (!callId) return;
    try {
      res.json(await calls.end(req.accountId!, callId));
    } catch (error) {
      handleCallError(error, res, next);
    }
  });

  return router;
}

function handleCallError(
  error: unknown,
  res: import("express").Response,
  next: import("express").NextFunction
) {
  if (error instanceof CallServiceError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  next(error);
}
