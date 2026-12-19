import "server-only";
import { redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";
import { getStaffMember, type StaffRole } from "./staff";

/**
 * Use at the top of every admin page and server action. Requires BOTH a session and a row in
 * style_mantra.staff (sessions are shared with Eastern Threads). Optionally requires a role.
 */
export async function requireStaff(opts: { role?: StaffRole } = {}) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/admin/login");
  const staff = await getStaffMember(supabase, user.id);
  if (!staff) redirect("/admin/login?error=not_staff");
  if (opts.role === "owner" && staff.role !== "owner") redirect("/admin?error=owner_only");
  return { supabase, user, staff };
}
