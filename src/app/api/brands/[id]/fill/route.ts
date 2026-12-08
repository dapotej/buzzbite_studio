import { NextResponse } from "next/server";
import { z } from "zod";
import { getBrand } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { postAllowance } from "@/lib/limits";
import { fillDates } from "@/lib/pipeline";
import { getSession } from "@/lib/accounts";
import { noteStep } from "@/lib/onboarding";

// Writing a batch of posts takes a minute or two.
export const maxDuration = 300;

const Body = z.object({ from: z.iso.date(), to: z.iso.date() });

/** Creates posts for up to 7 empty posting days between from and to. Call again until remaining is 0. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const { from, to } = Body.parse(await req.json());
  const s = await getSession();
  if (s) await noteStep(s.workspace.id, "asked");
  const allowed = await postAllowance(); // plan limit: posts per month
  return NextResponse.json(await fillDates(brand, from, to, Math.min(7, allowed)));
});
