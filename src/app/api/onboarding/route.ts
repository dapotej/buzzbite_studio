import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/accounts";
import { handle } from "@/lib/http";
import { SETUP_STEPS, noteStep } from "@/lib/onboarding";

const Body = z.object({ step: z.enum(SETUP_STEPS) });

/** The setup wizard reports each screen a workspace reaches, for the admin's onboarding funnel. */
export const POST = handle(async (req: Request) => {
  const s = await getSession();
  if (!s) return NextResponse.json({ ok: false }, { status: 401 });
  await noteStep(s.workspace.id, Body.parse(await req.json()).step);
  return NextResponse.json({ ok: true });
});
