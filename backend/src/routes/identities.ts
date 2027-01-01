import { Router } from "express";
import { z } from "zod";
import type { DatabaseAdapter } from "../storage";
import { requireAccount, type AuthenticatedRequest } from "../middleware/auth";
import { IdentityLinkError, IdentityLinkService } from "../services/identityLinkService";
import { uuidParam } from "./uuidParam";

export function createIdentityRouter(db: DatabaseAdapter): Router {
  const router = Router();
  const identities = new IdentityLinkService(db);
  router.use(requireAccount(db));

  router.get("/", async (req: AuthenticatedRequest, res) => {
    res.json({ identities: await identities.listIdentities(req.accountId!) });
  });

  router.post("/claim", async (req: AuthenticatedRequest, res, next) => {
    const parsed = z.object({ challenge: z.string().min(32).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid identity challenge required" });
      return;
    }
    try {
      res.status(201).json({ identity: await identities.claimChallenge(req.accountId!, parsed.data.challenge) });
    } catch (error) {
      if (error instanceof IdentityLinkError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  router.delete("/:identityId", async (req: AuthenticatedRequest, res, next) => {
    const identityId = uuidParam(req, res, "identityId", "Minecraft identity not found");
    if (!identityId) return;
    try {
      res.json(await identities.unlinkIdentity(req.accountId!, identityId));
    } catch (error) {
      if (error instanceof IdentityLinkError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  return router;
}
