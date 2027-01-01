import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { SqliteDatabase } from "../database";
import { requireAccount, type AuthenticatedRequest } from "../middleware/auth";
import { MessagingService } from "../services/messagingService";

export function createMessagingRouter(db: SqliteDatabase): Router {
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

  contactsRouter.get("/", (req: AuthenticatedRequest, res) => {
    res.json({ contacts: messaging.listContacts(req.accountId!) });
  });

  contactsRouter.post("/", contactRequestLimit, (req: AuthenticatedRequest, res) => {
    const parsed = z.object({ username: z.string().trim().min(3).max(32) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid username required" });
      return;
    }
    try {
      const result = messaging.addContact(req.accountId!, parsed.data.username);
      res.status(201).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Contact request failed";
      res.status(message === "Account not found" ? 404 : 409).json({ error: message });
    }
  });

  contactsRouter.post("/:contactId/accept", (req: AuthenticatedRequest, res) => {
    try {
      res.json(messaging.acceptContact(req.accountId!, String(req.params.contactId)));
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : "Contact request not found" });
    }
  });

  contactsRouter.delete("/:contactId", (req: AuthenticatedRequest, res) => {
    try {
      res.json(messaging.removeContact(req.accountId!, String(req.params.contactId)));
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : "Contact not found" });
    }
  });

  messagesRouter.get("/conversations", (req: AuthenticatedRequest, res) => {
    res.json({ conversations: messaging.listConversations(req.accountId!) });
  });

  messagesRouter.get("/:contactAccountId", (req: AuthenticatedRequest, res) => {
    try {
      res.json({
        messages: messaging.getConversation(req.accountId!, String(req.params.contactAccountId))
      });
    } catch (error) {
      res.status(403).json({ error: error instanceof Error ? error.message : "Conversation unavailable" });
    }
  });

  messagesRouter.post("/:contactAccountId", messageSendLimit, (req: AuthenticatedRequest, res) => {
    const parsed = z.object({ content: z.string().trim().min(1).max(2000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Message must contain 1 to 2000 characters" });
      return;
    }
    try {
      const message = messaging.sendMessage(
        req.accountId!,
        String(req.params.contactAccountId),
        parsed.data.content
      );
      res.status(201).json({ message });
    } catch (error) {
      res.status(403).json({ error: error instanceof Error ? error.message : "Message was not sent" });
    }
  });

  router.use("/contacts", contactsRouter);
  router.use("/messages", messagesRouter);
  return router;
}
