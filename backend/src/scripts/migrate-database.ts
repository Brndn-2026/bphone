import { config } from "../config";
import { createPostgresStorage } from "../storage";

async function main() {
  const connectionString = config.migrationDatabaseUrl ?? config.databaseUrl;
  if (!connectionString) {
    throw new Error("Set DATABASE_URL_UNPOOLED or DATABASE_URL before running migrations.");
  }
  if (new URL(connectionString).hostname.includes("pooler")) {
    throw new Error("Use Supabase's direct DATABASE_URL_UNPOOLED for schema migrations.");
  }

  const database = createPostgresStorage(connectionString, 1);
  try {
    await database.migrate();
    console.log("PostgreSQL schema migration complete.");
  } finally {
    await database.close();
  }
}

void main().catch((error: unknown) => {
  console.error("PostgreSQL migration failed", error);
  process.exitCode = 1;
});
