import { Router } from "express";
import { z } from "zod";
import type { DatabaseAdapter } from "../storage";
import { AccountService } from "../services/accountService";
import {
  requireAccount,
  requireSupabaseUser,
  requireWebsiteAccount,
  type AuthenticatedRequest
} from "../middleware/auth";
import { config } from "../config";
import { WebAccountError, WebAccountService } from "../services/webAccountService";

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

export function createAuthRouter(db: DatabaseAdapter): Router {
  const router = Router();
  const accounts = new AccountService(db);
  const webAccounts = new WebAccountService(db);

  router.get("/web/config", (_req, res) => {
    const enabled = Boolean(config.supabaseUrl && config.supabaseAnonKey);
    res.json({
      enabled,
      supabaseUrl: enabled ? config.supabaseUrl : undefined,
      supabaseAnonKey: enabled ? config.supabaseAnonKey : undefined
    });
  });

  router.post("/web/bootstrap", requireSupabaseUser(), async (req: AuthenticatedRequest, res, next) => {
    const parsed = z.object({ username: z.string().trim().max(32).optional() }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid BPhone profile setup" });
      return;
    }
    try {
      res.json({ account: await webAccounts.bootstrap(req.supabaseUser!, parsed.data.username) });
    } catch (error) {
      handleWebAccountError(error, res, next);
    }
  });

  router.get("/web/me", requireWebsiteAccount(db), async (req: AuthenticatedRequest, res, next) => {
    try {
      const account = await webAccounts.getProfile(req.accountId!);
      if (!account) {
        res.status(404).json({ error: "BPhone account not found" });
        return;
      }
      res.json({ account: {
        id: account.id,
        username: account.username,
        email: account.email,
        display_name: account.display_name,
        created_at: account.created_at,
        phonePasswordSet: Boolean(account.phone_password_set)
      } });
    } catch (error) {
      next(error);
    }
  });

  router.put("/web/profile", requireWebsiteAccount(db), async (req: AuthenticatedRequest, res, next) => {
    const parsed = z.object({
      username: z.string().trim().min(3).max(32),
      displayName: z.string().trim().max(64)
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid BPhone profile", details: parsed.error.flatten() });
      return;
    }
    try {
      res.json({ account: await webAccounts.updateProfile(
        req.accountId!,
        parsed.data.username,
        parsed.data.displayName
      ) });
    } catch (error) {
      handleWebAccountError(error, res, next);
    }
  });

  router.put("/web/phone-password", requireWebsiteAccount(db), async (req: AuthenticatedRequest, res, next) => {
    const parsed = z.object({ password: z.string().min(12).max(128) }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Phone password must be between 12 and 128 characters." });
      return;
    }
    try {
      await webAccounts.setPhonePassword(req.accountId!, parsed.data.password);
      res.json({ phonePasswordSet: true });
    } catch (error) {
      handleWebAccountError(error, res, next);
    }
  });

  router.post("/register", async (req, res, next) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid registration", details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await accounts.register(parsed.data.username, parsed.data.email, parsed.data.password, parsed.data.displayName);
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof Error && error.message === "Username or email is already registered") {
        res.status(409).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  router.post("/login", async (req, res, next) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid login" });
      return;
    }
    try {
      res.json(await accounts.login(parsed.data.identity, parsed.data.password));
    } catch (error) {
      if (error instanceof Error && error.message === "Invalid credentials") {
        res.status(401).json({ error: "Invalid credentials" });
        return;
      }
      next(error);
    }
  });

  router.post("/refresh", async (req, res, next) => {
    const parsed = z.string().min(20).safeParse(req.body?.refreshToken);
    if (!parsed.success) {
      res.status(400).json({ error: "Refresh token required" });
      return;
    }
    try {
      res.json(await accounts.refreshSession(parsed.data));
    } catch (error) {
      if (error instanceof Error && error.message === "Refresh session is invalid or expired") {
        res.status(401).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  router.post("/logout", requireAccount(db), async (req: AuthenticatedRequest, res, next) => {
    try {
      if (req.sessionId) await accounts.revokeSession(req.sessionId);
    } catch (error) {
      next(error);
      return;
    }
    res.status(204).send();
  });

  router.get("/me", requireAccount(db), async (req: AuthenticatedRequest, res, next) => {
    let account;
    try {
      account = req.accountId ? await accounts.getAccount(req.accountId) : undefined;
    } catch (error) {
      next(error);
      return;
    }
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

  router.post("/recovery/reset", async (req, res, next) => {
    const parsed = z.object({ token: z.string().min(20), password: z.string().min(12).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid recovery request" });
      return;
    }
    try {
      await accounts.resetPassword(parsed.data.token, parsed.data.password);
      res.json({ message: "Password reset successfully" });
    } catch (error) {
      if (error instanceof Error && (
        error.message === "Password must be at least 12 characters"
        || error.message === "Recovery token is invalid or expired"
      )) {
        res.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  return router;
}

function handleWebAccountError(
  error: unknown,
  res: import("express").Response,
  next: import("express").NextFunction
) {
  if (error instanceof WebAccountError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  next(error);
}
