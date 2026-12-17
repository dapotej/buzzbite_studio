import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** The build that's live now; open tabs compare it with the build they loaded. */
export function GET() {
  return NextResponse.json({ build: process.env.BUZZBITE_BUILD ?? "" }, { headers: { "Cache-Control": "no-store" } });
}
