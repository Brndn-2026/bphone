import { createApp } from "./app";
import { config } from "./config";
import { createDatabase } from "./database";
import { createPostgresStorage } from "./storage";

async function start() {
  if (process.env.NODE_ENV === "production" && !config.databaseUrl) {
    throw new Error("DATABASE_URL is required in production; SQLite is for local development only.");
  }
  if (process.env.NODE_ENV === "production" && !process.env.JWT_SECRET?.trim()) {
    throw new Error("JWT_SECRET must be set in production.");
  }

  const database = config.databaseUrl
    ? createPostgresStorage(config.databaseUrl, config.databasePoolMax)
    : createAppDatabase();
  try {
    if ("verifyMigrated" in database) await database.verifyMigrated();
  } catch (error) {
    await database.close();
    throw error;
  }

  const app = createApp(database);
  const server = app.listen(config.port, () => {
    console.log(`BPhone backend listening on port ${config.port}`);
  });
  const shutdown = () => {
    server.close(() => {
      Promise.resolve(database.close()).catch((error: unknown) => {
        console.error("Could not close the BPhone database cleanly", error);
        process.exitCode = 1;
      });
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

function createAppDatabase() {
  return createDatabase(config.databasePath);
}

void start().catch((error: unknown) => {
  console.error("BPhone backend failed to start", error);
  process.exitCode = 1;
});
