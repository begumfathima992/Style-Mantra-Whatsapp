import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Liveness + which commit is deployed (Render sets RENDER_GIT_COMMIT). No secrets. */
export function GET() {
  return NextResponse.json({ ok: true, commit: (process.env.RENDER_GIT_COMMIT ?? "local").slice(0, 7) });
}
