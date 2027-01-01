import express from "express";
import path from "node:path";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import type { SqliteDatabase } from "./database";
import { createDatabase } from "./database";
import { createSqliteStorage, type DatabaseAdapter } from "./storage";
import { config } from "./config";
import { createAuthRouter } from "./routes/auth";
import { createServerRouter } from "./routes/servers";
import { createMessagingRouter } from "./routes/messaging";
import { createIdentityRouter } from "./routes/identities";
import { createAppRouter, type AppDraftGenerator } from "./routes/apps";
import { createCallRouter, createCapabilityRouter } from "./routes/calls";

export function createApp(
  database: DatabaseAdapter | SqliteDatabase = createDatabase(config.databasePath),
  appDraftGenerator?: AppDraftGenerator
) {
  const db = "prepare" in database ? createSqliteStorage(database) : database;
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        connectSrc: [
          "'self'",
          ...(config.supabaseUrl ? [new URL(config.supabaseUrl).origin] : [])
        ]
      }
    }
  }));
  app.use(cors({ origin: config.corsOrigin === "*" ? true : config.corsOrigin }));
  app.use(express.json({ limit: "1mb" }));

  app.use("/api/auth", rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false
  }), createAuthRouter(db));

  app.use("/api/servers", createServerRouter(db));
  app.use("/api/identities", createIdentityRouter(db));
  app.use("/api/apps", createAppRouter(db, appDraftGenerator));
  app.use("/api/capabilities", createCapabilityRouter(db));
  app.use("/api/calls", createCallRouter(db));
  app.use("/api", createMessagingRouter(db));
  app.use(
    "/studio/vendor",
    express.static(path.resolve(process.cwd(), "node_modules/@supabase/supabase-js/dist/umd"))
  );
  app.use("/studio", express.static(path.resolve(process.cwd(), "studio")));
  app.get("/api/health", (_req, res) => res.json({ status: "ok", service: "bphone-backend" }));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(error);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}
