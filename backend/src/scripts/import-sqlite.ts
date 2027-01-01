import Database from "better-sqlite3";
import fs from "node:fs";
import { config } from "../config";
import { createPostgresStorage } from "../storage";

const tables = [
  "accounts",
  "sessions",
  "servers",
  "minecraft_identity_links",
  "identity_link_challenges",
  "audit_log",
  "contacts",
  "messages",
  "apps",
  "app_installations",
  "server_public_info",
  "client_capabilities",
  "calls",
  "call_signals"
] as const;
const batchSize = 100;

async function main() {
  const connectionString = config.migrationDatabaseUrl ?? config.databaseUrl;
  if (!connectionString) {
    throw new Error("Set DATABASE_URL_UNPOOLED or DATABASE_URL before importing SQLite data.");
  }
  if (new URL(connectionString).hostname.includes("pooler")) {
    throw new Error("Use Supabase's direct DATABASE_URL_UNPOOLED for data imports.");
  }
  if (!fs.existsSync(config.databasePath)) {
    throw new Error(`SQLite database file was not found: ${config.databasePath}`);
  }

  const source = new Database(config.databasePath, { readonly: true, fileMustExist: true });
  const destination = createPostgresStorage(connectionString, 1);
  try {
    for (const table of tables) {
      const existing = await destination.get<{ present: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM "${table}") AS present`
      );
      if (existing?.present) {
        throw new Error(`Destination table ${table} is not empty; import requires a fresh PostgreSQL database.`);
      }
    }

    await destination.transaction(async () => {
      for (const table of tables) {
        await importTable(source, destination, table);
      }
      await destination.get(`
        SELECT setval(
          pg_get_serial_sequence('call_signals', 'id'),
          COALESCE((SELECT MAX(id) FROM call_signals), 1),
          EXISTS (SELECT 1 FROM call_signals)
        )
      `);
    });

    for (const table of tables) {
      const sourceCount = (source.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get() as { count: number }).count;
      const destinationCount = await destination.get<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM "${table}"`
      );
      if (Number(destinationCount?.count) !== sourceCount) {
        throw new Error(`Row count mismatch for ${table}: SQLite=${sourceCount}, PostgreSQL=${destinationCount?.count}`);
      }
      console.log(`${table}: ${sourceCount} rows verified`);
    }
    console.log("SQLite import completed; source database was not modified.");
  } finally {
    source.close();
    await destination.close();
  }
}

async function importTable(
  source: Database.Database,
  destination: ReturnType<typeof createPostgresStorage>,
  table: typeof tables[number]
) {
  let cursor = 0;
  while (true) {
    const rows = source.prepare(`
      SELECT rowid AS __source_rowid, * FROM "${table}"
      WHERE rowid > ? ORDER BY rowid LIMIT ?
    `).all(cursor, batchSize) as Array<Record<string, unknown> & { __source_rowid: number }>;
    if (rows.length === 0) return;

    const columns = Object.keys(rows[0]).filter((column) => column !== "__source_rowid");
    const values: unknown[] = [];
    const rowValues = rows.map((row) => {
      cursor = row.__source_rowid;
      values.push(...columns.map((column) => row[column]));
      return `(${columns.map(() => "?").join(", ")})`;
    });
    await destination.run(
      `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES ${rowValues.join(", ")}`,
      ...values
    );
  }
}

void main().catch((error: unknown) => {
  console.error("SQLite import failed", error);
  process.exitCode = 1;
});
