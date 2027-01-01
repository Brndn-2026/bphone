import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { Pool, type PoolClient } from "pg";

export interface DatabaseAdapter {
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  transaction<T>(callback: () => Promise<T>): Promise<T>;
  close(): void | Promise<void>;
}

class AsyncMutex {
  private tail = Promise.resolve();

  async run<T>(operation: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const previous = this.tail;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }
}

export class SqliteStorage implements DatabaseAdapter {
  private readonly mutex = new AsyncMutex();
  private readonly transactionContext = new AsyncLocalStorage<boolean>();

  constructor(readonly raw: Database.Database) {}

  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    return this.withLock(() => this.raw.prepare(sql).all(...sqliteParams(params)) as T[]);
  }

  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    return this.withLock(() => this.raw.prepare(sql).get(...sqliteParams(params)) as T | undefined);
  }

  run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
    return this.withLock(() => {
      const result = this.raw.prepare(sql).run(...sqliteParams(params));
      return { changes: result.changes };
    });
  }

  async transaction<T>(callback: () => Promise<T>): Promise<T> {
    if (this.transactionContext.getStore()) return callback();
    return this.mutex.run(async () => {
      this.raw.exec("BEGIN IMMEDIATE");
      try {
        const result = await this.transactionContext.run(true, callback);
        this.raw.exec("COMMIT");
        return result;
      } catch (error) {
        this.raw.exec("ROLLBACK");
        throw error;
      }
    });
  }

  close() {
    this.raw.close();
  }

  private withLock<T>(operation: () => T): Promise<T> {
    if (this.transactionContext.getStore()) return Promise.resolve(operation());
    return this.mutex.run(operation);
  }
}

function sqliteParams(params: unknown[]) {
  return params.map((value) => typeof value === "boolean" ? Number(value) : value);
}

export class PostgresStorage implements DatabaseAdapter {
  private readonly transactionContext = new AsyncLocalStorage<PoolClient>();

  constructor(private readonly pool: Pool) {}

  static connect(connectionString: string, maxConnections = 5) {
    const url = new URL(connectionString);
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
      throw new TypeError("DATABASE_URL must be a PostgreSQL connection URL");
    }
    if (!Number.isInteger(maxConnections) || maxConnections < 1 || maxConnections > 20) {
      throw new RangeError("DATABASE_POOL_MAX must be an integer from 1 to 20");
    }
    return new PostgresStorage(new Pool({
      connectionString,
      max: maxConnections,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000
    }));
  }

  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    const result = await this.query(sql, params);
    return result.rows as T[];
  }

  async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    const result = await this.query(sql, params);
    return result.rows[0] as T | undefined;
  }

  async run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
    const result = await this.query(sql, params);
    return { changes: result.rowCount ?? 0 };
  }

  async transaction<T>(callback: () => Promise<T>): Promise<T> {
    if (this.transactionContext.getStore()) return callback();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await this.transactionContext.run(client, callback);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async migrate() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    for (const migration of this.migrationFiles()) {
      const applied = await this.pool.query(
        "SELECT 1 FROM schema_migrations WHERE version = $1",
        [migration.version]
      );
      if (applied.rowCount) continue;

      const sql = fs.readFileSync(migration.path, "utf8");
      await this.transaction(async () => {
        const client = this.transactionContext.getStore();
        if (!client) throw new Error("PostgreSQL migration transaction is not active");
        await client.query(sql);
        await this.query("INSERT INTO schema_migrations (version) VALUES (?)", [migration.version]);
      });
    }
  }

  async verifyMigrated() {
    const result = await this.pool.query("SELECT version FROM schema_migrations");
    const applied = new Set(result.rows.map((row: { version: string }) => row.version));
    const missing = this.migrationFiles().filter((migration) => !applied.has(migration.version));
    if (missing.length) {
      throw new Error(`Supabase schema is missing migrations: ${missing.map((migration) => migration.version).join(", ")}. Run npm run db:migrate first.`);
    }
  }

  close() {
    return this.pool.end();
  }

  private migrationFiles() {
    const directory = path.resolve(process.cwd(), "backend", "migrations");
    return fs.readdirSync(directory)
      .filter((name) => /^\d+_.+\.sql$/.test(name))
      .sort()
      .map((name) => ({
        version: name.slice(0, -4),
        path: path.join(directory, name)
      }));
  }

  private query(sql: string, params: unknown[]) {
    const client = this.transactionContext.getStore();
    const statement = preparePostgresStatement(sql, params.length);
    return client
      ? client.query(statement, params)
      : this.pool.query(statement, params);
  }
}

export function preparePostgresStatement(sql: string, parameterCount: number) {
  let queryIndex = 0;
  const statement = sql.replace(/\?/g, () => {
    queryIndex += 1;
    return `$${queryIndex}`;
  });
  if (queryIndex !== parameterCount) {
    throw new Error(`SQL expected ${queryIndex} parameters but received ${parameterCount}`);
  }
  return statement;
}

export function createSqliteStorage(database: Database.Database) {
  return new SqliteStorage(database);
}

export function createPostgresStorage(connectionString: string, maxConnections = 5) {
  return PostgresStorage.connect(connectionString, maxConnections);
}

export function isUniqueConstraintError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  return candidate.code === "23505"
    || (typeof candidate.message === "string" && candidate.message.includes("UNIQUE constraint failed"));
}
