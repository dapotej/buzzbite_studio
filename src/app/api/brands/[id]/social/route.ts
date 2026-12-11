import { NextResponse, after } from "next/server";
import { maybeLearn } from "@/lib/pastPosts";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { connectionLimits, enforceSocialLimits } from "@/lib/connections";
import { getBrand, setBrandSocial } from "@/lib/db";
import { handle, notFound } from "@/lib/http";
import { disconnectAccount, listAccounts, postingConfigured } from "@/lib/zernio";

/** The brand's connected accounts, refreshed from the posting service. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const s = await requireSession();
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const limits = connectionLimits(s.workspace);
  if (!postingConfigured()) return NextResponse.json({ configured: false, accounts: brand.social.accounts, limits });
  if (!brand.social.profileId) return NextResponse.json({ configured: true, accounts: [], limits });
  const { accounts, notice } = await enforceSocialLimits(s.workspace, brand, await listAccounts(brand.social.profileId));
  await setBrandSocial(id, { ...brand.social, accounts });
  // A newly connected account: read its past posts to learn from (in the background).
  if (accounts.some((a) => !brand.social.accounts.some((b) => b.id === a.id))) {
    const fresh = { ...brand, social: { ...brand.social, accounts } };
    after(() => maybeLearn(fresh).catch((e) => console.error("past posts failed", id, e)));
  }
  return NextResponse.json({ configured: true, accounts, limits, notice });
});

const Del = z.object({ account: z.string().min(1).max(64) });

export const DELETE = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { account } = Del.parse(Object.fromEntries(new URL(req.url).searchParams));
  const brand = await getBrand(id);
  if (!brand) return notFound();
  if (!brand.social.accounts.some((a) => a.id === account)) return notFound();
  await disconnectAccount(account);
  const accounts = brand.social.accounts.filter((a) => a.id !== account);
  await setBrandSocial(id, { ...brand.social, accounts });
  return NextResponse.json({ configured: true, accounts });
});
