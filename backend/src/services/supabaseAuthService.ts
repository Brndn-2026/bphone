import { createClient, type User } from "@supabase/supabase-js";
import { config } from "../config";

let client: ReturnType<typeof createClient> | undefined;

export function getSupabaseAuthClient() {
  if (!config.supabaseUrl || !config.supabaseAnonKey) return undefined;
  if (!client) {
    client = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    });
  }
  return client;
}

export async function verifySupabaseAccessToken(accessToken: string) {
  const supabase = getSupabaseAuthClient();
  if (!supabase) return undefined;
  const { data, error } = await supabase.auth.getClaims(accessToken);
  if (error) {
    if (error.status !== undefined && error.status >= 400 && error.status < 500) return undefined;
    throw error;
  }
  if (typeof data?.claims?.sub !== "string") return undefined;
  return data.claims;
}

export async function getSupabaseUser(accessToken: string): Promise<User | undefined> {
  const supabase = getSupabaseAuthClient();
  if (!supabase) return undefined;
  const { data, error } = await supabase.auth.getUser(accessToken);
  if (error) {
    if (error.status !== undefined && error.status >= 400 && error.status < 500) return undefined;
    throw error;
  }
  return data.user ?? undefined;
}
