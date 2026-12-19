import "server-only";
import { createClient } from "@supabase/supabase-js";
import { env } from "../env";
import { DB_SCHEMA, type Db } from "../db";

let client: Db | undefined;

/** Service-role client on the style_mantra schema. Bypasses RLS: use only in webhooks, the queue and trusted server code. */
export function supabaseAdmin(): Db {
  if (!client) {
    const e = env();
    client = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
      db: { schema: DB_SCHEMA },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}
