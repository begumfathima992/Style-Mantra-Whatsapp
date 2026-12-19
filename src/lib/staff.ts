import type { SupabaseClient } from "@supabase/supabase-js";

export type StaffRole = "owner" | "staff";
export interface StaffMember {
  user_id: string;
  role: StaffRole;
  name: string;
}

/**
 * Is this signed-in user Style Mantra staff? auth.users is shared with Eastern Threads,
 * so a valid session alone proves nothing: the user must have a row in style_mantra.staff.
 * Uses the caller's own session (RLS policy staff_read_self lets a user see only their row).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getStaffMember(supabase: SupabaseClient<any, any, any>, userId: string): Promise<StaffMember | null> {
  const { data, error } = await supabase.from("staff").select("user_id, role, name").eq("user_id", userId).maybeSingle();
  if (error) {
    console.error("[staff] lookup failed", error.message);
    return null; // fail closed
  }
  return (data as StaffMember | null) ?? null;
}
