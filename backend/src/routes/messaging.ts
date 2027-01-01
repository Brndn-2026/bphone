import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { DatabaseAdapter } from "../storage";
import { requireAccount, type AuthenticatedRequest } from "../middleware/auth";
import { MessagingService } from "../services/messagingService";
import { uuidParam } from "./uuidParam";

export function createMessagingRouter(db: DatabaseAdapter): Router {
  const router = Router();
  const contactsRouter = Router();
  const messagesRouter = Router();
  const messaging = new MessagingService(db);
  const contactRequestLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Too many contact requests" })
  });
  const messageSendLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Too many messages" })
  });
  contactsRouter.use(requireAccount(db));
  messagesRouter.use(requireAccount(db));

  contactsRouter.get("/", async (req: AuthenticatedRequest, res) => {
    res.json({ contacts: await messaging.listContacts(req.accountId!) });
  });

  contactsRouter.post("/", contactRequestLimit, async (req: AuthenticatedRequest, res, next) => {
    const parsed = z.object({ username: z.string().trim().min(3).max(32) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid username required" });
      return;
    }
    try {
      const result = await messaging.addContact(req.accountId!, parsed.data.username);
      res.status(201).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Contact request failed";
      if (message === "Account not found") {
        res.status(404).json({ error: message });
        return;
      }
      if (message === "You cannot add yourself as a contact" || message === "Contact request already exists") {
        res.status(409).json({ error: message });
        return;
      }
      next(error);
    }
  });

  contactsRouter.post("/:contactId/accept", async (req: AuthenticatedRequest, res, next) => {
    const contactId = uuidParam(req, res, "contactId", "Contact request not found");
    if (!contactId) return;
    try {
      res.json(await messaging.acceptContact(req.accountId!, contactId));
    } catch (error) {
      if (error instanceof Error && error.message === "Incoming contact request not found") {
        res.status(404).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  contactsRouter.delete("/:contactId", async (req: AuthenticatedRequest, res, next) => {
    const contactId = uuidParam(req, res, "contactId", "Contact not found");
    if (!contactId) return;
    try {
      res.json(await messaging.removeContact(req.accountId!, contactId));
    } catch (error) {
      if (error instanceof Error && error.message === "Contact not found") {
        res.status(404).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  messagesRouter.get("/conversations", async (req: AuthenticatedRequest, res) => {
    res.json({ conversations: await messaging.listConversations(req.accountId!) });
  });

  messagesRouter.get("/:contactAccountId", async (req: AuthenticatedRequest, res, next) => {
    const contactAccountId = uuidParam(
      req,
      res,
      "contactAccountId",
      "You can only message accepted contacts"
    );
    if (!contactAccountId) return;
    try {
      res.json({
        messages: await messaging.getConversation(req.accountId!, contactAccountId)
      });
    } catch (error) {
      if (error instanceof Error && (
        error.message === "You cannot message yourself"
        || error.message === "You can only message accepted contacts"
      )) {
        res.status(403).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  messagesRouter.post("/:contactAccountId", messageSendLimit, async (req: AuthenticatedRequest, res, next) => {
    const contactAccountId = uuidParam(
      req,
      res,
      "contactAccountId",
      "You can only message accepted contacts"
    );
    if (!contactAccountId) return;
    const parsed = z.object({ content: z.string().trim().min(1).max(2000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Message must contain 1 to 2000 characters" });
      return;
    }
    try {
      const message = await messaging.sendMessage(
        req.accountId!,
        contactAccountId,
        parsed.data.content
      );
      res.status(201).json({ message });
    } catch (error) {
      if (error instanceof Error && (
        error.message === "You cannot message yourself"
        || error.message === "You can only message accepted contacts"
      )) {
        res.status(403).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  router.use("/contacts", contactsRouter);
  router.use("/messages", messagesRouter);
  return router;
}
