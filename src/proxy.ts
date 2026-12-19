import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { DB_SCHEMA } from "@/lib/db";
import { getStaffMember } from "@/lib/staff";

/**
 * Guards /admin. auth.users is shared with another shop, so a session is not enough:
 * the user must also be in style_mantra.staff. (Pages and server actions re-check with
 * requireStaff(), and RLS checks again in the database.)
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    db: { schema: DB_SCHEMA },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        toSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const path = request.nextUrl.pathname;
  if (path.startsWith("/admin/login")) return response;

  const { data: { user } } = await supabase.auth.getUser();
  const url = request.nextUrl.clone();
  url.pathname = "/admin/login";
  url.search = "";
  if (!user) return NextResponse.redirect(url);

  if (!(await getStaffMember(supabase, user.id))) {
    url.searchParams.set("error", "not_staff");
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = { matcher: ["/admin/:path*"] };
