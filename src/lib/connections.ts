import "server-only";
import { neon } from "@neondatabase/serverless";
import type { Workspace } from "./accounts";
import { PLATFORM_NAMES, type Brand, type Platform, type SocialAccount } from "./types";
import { disconnectAccount } from "./zernio";

// Every connected account costs us each month (Zernio charges per account), so connections are
// limited: a free trial gets one social account and no ad account; paid plans get one account per
// platform per brand (Instagram, LinkedIn and TikTok) and one Meta ad account per brand. Brands already
// follow the plan, so the limits grow with it.

const sql = () => neon(process.env.DATABASE_URL!);

const isTrial = (ws: Workspace) => ws.plan === "trial";
export const TRIAL_ACCOUNTS = 1;

export type ConnectionLimits = { trial: boolean; socialTotal: number | null; ads: boolean };
export function connectionLimits(ws: Workspace): ConnectionLimits {
  return isTrial(ws) ? { trial: true, socialTotal: TRIAL_ACCOUNTS, ads: false } : { trial: false, socialTotal: null, ads: true };
}

/** Social accounts connected to the workspace's other brands. */
async function otherAccounts(ws: Workspace, brandId: string): Promise<number> {
  const [r] = await sql()`select coalesce(sum(jsonb_array_length(coalesce(social->'accounts', '[]'::jsonb))), 0)::int as n
    from brands where workspace_id = ${ws.id} and id <> ${brandId}`;
  return Number(r?.n ?? 0);
}

/** Why this platform can't be connected to the brand now, or null if it can (reconnecting the same platform always can). */
export async function socialConnectProblem(ws: Workspace, brand: Brand, platform: Platform): Promise<string | null> {
  if (!isTrial(ws)) return null;
  const here = brand.social.accounts.filter((a) => a.platform !== platform).length;
  if (here + (await otherAccounts(ws, brand.id)) >= TRIAL_ACCOUNTS) {
    return `Your free trial includes ${TRIAL_ACCOUNTS} connected account. Choose a plan to connect ${PLATFORM_NAMES[platform]} as well.`;
  }
  return null;
}

/**
 * Applies the limits to the accounts the posting service reports after a connection. One account per
 * platform: connecting a different account for a platform swaps it in (the old one is disconnected).
 * On a trial, accounts beyond the one allowed are disconnected again.
 */
export async function enforceSocialLimits(ws: Workspace, brand: Brand, fresh: SocialAccount[]): Promise<{ accounts: SocialAccount[]; notice: string | null }> {
  const before = new Set(brand.social.accounts.map((a) => a.id));
  const keep: SocialAccount[] = [];
  const drop: SocialAccount[] = [];
  for (const platform of new Set(fresh.map((a) => a.platform))) {
    const list = fresh.filter((a) => a.platform === platform);
    // Prefer the newly connected one (a swap); otherwise the one we already had.
    const chosen = list.find((a) => !before.has(a.id)) ?? list[0];
    keep.push(chosen);
    drop.push(...list.filter((a) => a !== chosen));
  }
  let notice: string | null = null;
  if (isTrial(ws)) {
    // Accounts already connected are kept (the limit stops new ones); new ones only while there's room.
    const old = keep.filter((a) => before.has(a.id));
    const added = keep.filter((a) => !before.has(a.id));
    const room = Math.max(0, TRIAL_ACCOUNTS - (await otherAccounts(ws, brand.id)) - old.length);
    const over = added.splice(room);
    keep.splice(0, keep.length, ...old, ...added);
    if (over.length) {
      drop.push(...over);
      notice = `Your free trial includes ${TRIAL_ACCOUNTS} connected account, so ${over.map((a) => a.name).join(" and ")} wasn't kept. Choose a plan to connect more.`;
    }
  }
  for (const a of drop) {
    try { await disconnectAccount(a.id); } catch (e) { console.error("could not disconnect extra account", a.id, e); }
  }
  return { accounts: keep, notice };
}
