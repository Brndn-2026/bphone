import { Router } from "express";
import { z } from "zod";
import type { SqliteDatabase } from "../database";
import { AccountService } from "../services/accountService";
import { requireAccount, type AuthenticatedRequest } from "../middleware/auth";

const registerSchema = z.object({
  username: z.string().trim().min(3).max(32),
  email: z.string().email().max(254),
  password: z.string().min(12).max(128),
  displayName: z.string().trim().max(64).optional()
});

const loginSchema = z.object({
  identity: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(128)
});

export function createAuthRouter(db: SqliteDatabase): Router {
  const router = Router();
  const accounts = new AccountService(db);

  router.post("/register", async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid registration", details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await accounts.register(parsed.data.username, parsed.data.email, parsed.data.password, parsed.data.displayName);
      res.status(201).json(result);
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : "Registration failed" });
    }
  });

  router.post("/login", async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid login" });
      return;
    }
    try {
      res.json(await accounts.login(parsed.data.identity, parsed.data.password));
    } catch {
      res.status(401).json({ error: "Invalid credentials" });
    }
  });

  router.post("/refresh", (req, res) => {
    const parsed = z.string().min(20).safeParse(req.body?.refreshToken);
    if (!parsed.success) {
      res.status(400).json({ error: "Refresh token required" });
      return;
    }
    try {
      res.json(accounts.refreshSession(parsed.data));
    } catch (error) {
      res.status(401).json({ error: error instanceof Error ? error.message : "Invalid refresh session" });
    }
  });

  router.post("/logout", requireAccount(db), (req: AuthenticatedRequest, res) => {
    if (req.sessionId) accounts.revokeSession(req.sessionId);
    res.status(204).send();
  });

  router.get("/me", requireAccount(db), (req: AuthenticatedRequest, res) => {
    const account = req.accountId ? accounts.getAccount(req.accountId) : undefined;
    if (!account) {
      res.status(404).json({ error: "Account not found" });
      return;
    }
    res.json({ account });
  });

  router.post("/recovery/request", async (req, res) => {
    const parsed = z.object({ email: z.string().email().max(254) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid email required" });
      return;
    }
    const token = await accounts.requestRecovery(parsed.data.email);
    if (process.env.NODE_ENV !== "production" && token) {
      res.json({ message: "If the account exists, recovery instructions were generated.", recoveryToken: token });
      return;
    }
    res.json({ message: "If the account exists, recovery instructions were sent." });
  });

  router.post("/recovery/reset", async (req, res) => {
    const parsed = z.object({ token: z.string().min(20), password: z.string().min(12).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid recovery request" });
      return;
    }
    try {
      await accounts.resetPassword(parsed.data.token, parsed.data.password);
      res.json({ message: "Password reset successfully" });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Password reset failed" });
    }
  });

  return router;
}
