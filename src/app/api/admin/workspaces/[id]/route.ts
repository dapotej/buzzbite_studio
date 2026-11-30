import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { extendTrial, setComplimentary } from "@/lib/admin";
import { handle } from "@/lib/http";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("extend"), days: z.number().int().min(1).max(90) }),
  z.object({ action: z.literal("complimentary"), on: z.boolean() }),
]);

/** Internal: admin actions on a customer's workspace. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const s = await requireSession();
  if (s.workspace.plan !== "internal" || s.role !== "owner") return NextResponse.json({ error: "Not found." }, { status: 404 });
  const { id } = await ctx.params;
  if (id === s.workspace.id) return NextResponse.json({ error: "That's Buzzbite's own workspace." }, { status: 400 });
  const b = Body.parse(await req.json());
  if (b.action === "extend") await extendTrial(id, b.days);
  else await setComplimentary(id, b.on);
  return NextResponse.json({ ok: true });
});
