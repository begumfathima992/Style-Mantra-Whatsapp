/**
 * Give someone access to Style Mantra /admin.
 *   npx tsx scripts/create-staff.ts <email> <password> [name] [owner|staff]
 * If the email already has an account (e.g. from Eastern Threads, which shares sign-ins),
 * that account is NOT changed: it's just added to style_mantra.staff and the password arg is ignored.
 */
import { addStaff, adminClient, findOrCreateUser } from "./lib";

const [email, password, name, role = "staff"] = process.argv.slice(2);
if (!email || !password) throw new Error("usage: create-staff.ts <email> <password> [name] [owner|staff]");
if (role !== "owner" && role !== "staff") throw new Error("role must be owner or staff");

const db = adminClient();
const { user, created } = await findOrCreateUser(db, email, password);
await addStaff(db, user.id, role, name ?? email.split("@")[0]!);
console.log(created ? `Created ${email} as ${role}.` : `${email} already had an account (password unchanged); added as ${role}.`);
