import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { socialConnectProblem } from "@/lib/connections";
import { getBrand, setBrandSocial } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { PLATFORMS } from "@/lib/types";
import { connectUrl, ensureProfile } from "@/lib/zernio";

const Body = z.object({ platform: z.enum(PLATFORMS), back: z.string().regex(/^\/(setup|b\/)[^\s]*$/).max(300).optional() });

/** Returns the platform's login link; after logging in, the person comes back to the brand kit. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { platform, back: backTo } = Body.parse(await req.json());
  const s = await requireSession();
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const problem = await socialConnectProblem(s.workspace, brand, platform);
  if (problem) return NextResponse.json({ error: problem, upgrade: true }, { status: 403 });
  let profileId = brand.social.profileId;
  if (!profileId) {
    profileId = await ensureProfile({ id: brand.id, name: brand.name, tz: brand.settings.tz });
    await setBrandSocial(id, { ...brand.social, profileId });
  }
  const back = new URL(backTo ? `${backTo}${backTo.includes("?") ? "&" : "?"}connected=${platform}` : `/b/${id}/kit?connected=${platform}#accounts`, req.url).toString();
  return NextResponse.json({ url: await connectUrl(profileId, platform, back) });
});
