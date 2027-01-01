export const config = {
  port: Number(process.env.PORT ?? 3000),
  databasePath: process.env.DATABASE_PATH ?? "./data/bphone.db",
  databaseUrl: process.env.DATABASE_URL?.trim() || undefined,
  migrationDatabaseUrl: process.env.DATABASE_URL_UNPOOLED?.trim() || undefined,
  databasePoolMax: Number(process.env.DATABASE_POOL_MAX ?? 5),
  supabaseUrl: process.env.SUPABASE_URL?.trim() || undefined,
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY?.trim() || undefined,
  jwtSecret: process.env.JWT_SECRET ?? "development-only-change-this-secret",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  corsOrigin: process.env.CORS_ORIGIN ?? "*"
};
