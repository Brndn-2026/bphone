import express from "express";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import type { SqliteDatabase } from "./database";
import { createDatabase } from "./database";
import { config } from "./config";
import { createAuthRouter } from "./routes/auth";
import { createServerRouter } from "./routes/servers";
import { createMessagingRouter } from "./routes/messaging";

export function createApp(db: SqliteDatabase = createDatabase(config.databasePath)) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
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
  app.use("/api", createMessagingRouter(db));
  app.get("/api/health", (_req, res) => res.json({ status: "ok", service: "bphone-backend" }));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(error);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}
