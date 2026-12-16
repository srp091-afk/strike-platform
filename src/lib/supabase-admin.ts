import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { getSupabaseUrl } from "@/lib/supabase";

let cachedKey: string | null = null;
let cachedClient: SupabaseClient | null = null;

export function createSupabaseAdminClient(): SupabaseClient {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  }

  const url = getSupabaseUrl();
  const key = `${url}::${serviceRoleKey}`;
  if (cachedClient && cachedKey === key) {
    return cachedClient;
  }

  cachedKey = key;
  cachedClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return cachedClient;
}
