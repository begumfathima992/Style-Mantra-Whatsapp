import { config } from "dotenv";
import { createClient, type User } from "@supabase/supabase-js";

config({ path: ".env.local" });
config();

export const DB_SCHEMA = process.env.SUPABASE_DB_SCHEMA || "style_mantra";
if (DB_SCHEMA !== "style_mantra") throw new Error(`SUPABASE_DB_SCHEMA must be "style_mantra"`);

export function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (in .env.local)");
  return createClient(url, key, { db: { schema: "style_mantra" }, auth: { persistSession: false } });
}

/**
 * auth.users is SHARED with Eastern Threads. Find a user by email, or create one.
 * An existing user is never modified (no password reset, no metadata change):
 * they keep signing in with their existing password.
 */
export async function findOrCreateUser(db: ReturnType<typeof adminClient>, email: string, password: string): Promise<{ user: User; created: boolean }> {
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (data.user) return { user: data.user, created: true };
  if (error && !/already|registered|exists/i.test(error.message)) throw error;
  for (let page = 1; page < 100; page++) {
    const { data: list, error: lErr } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (lErr) throw lErr;
    const found = list.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (found) return { user: found, created: false };
    if (list.users.length < 1000) break;
  }
  throw new Error(`User ${email} exists but could not be found`);
}

export async function addStaff(db: ReturnType<typeof adminClient>, userId: string, role: "owner" | "staff", name: string) {
  const { error } = await db.from("staff").upsert({ user_id: userId, role, name }, { onConflict: "user_id" });
  if (error) throw error;
}
