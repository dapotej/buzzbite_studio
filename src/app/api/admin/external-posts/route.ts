import { NextResponse } from "next/server";
import { requireSession } from "@/lib/accounts";
import { handle } from "@/lib/http";
import { listBrands } from "@/lib/db";
import { PostingError, getExternalPosts } from "@/lib/zernio";

export const maxDuration = 60;

/**
 * Internal check, read only: what Zernio returns for posts our own brands published outside
 * Buzzbite. Answers whether "learn from your existing posts" is possible, per platform.
 */
export const GET = handle(async () => {
  const s = await requireSession();
  if (s.workspace.plan !== "internal") return NextResponse.json({ error: "Not found." }, { status: 404 });
  const from = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const out = [];
  for (const b of await listBrands()) {
    if (!b.social.profileId || !b.social.accounts.length) continue;
    try {
      const { posts, pages } = await getExternalPosts(b.social.profileId, from);
      const by: Record<string, { posts: number; withCaption: number; withMedia: number; withNumbers: number; oldest: string | null }> = {};
      for (const p of posts) {
        const k = p.platform ?? p.platforms?.[0]?.platform ?? "unknown";
        const e = (by[k] ??= { posts: 0, withCaption: 0, withMedia: 0, withNumbers: 0, oldest: null });
        const a = p.analytics ?? p.platforms?.[0]?.analytics ?? {};
        e.posts++;
        if (p.content?.trim()) e.withCaption++;
        if (p.thumbnailUrl || p.mediaItems?.length) e.withMedia++;
        if (Object.values(a).some((v) => typeof v === "number" && v > 0)) e.withNumbers++;
        if (p.publishedAt && (!e.oldest || p.publishedAt < e.oldest)) e.oldest = p.publishedAt.slice(0, 10);
      }
      out.push({
        brand: b.name, connected: b.social.accounts.map((a) => a.platform), pages, byPlatform: by,
        samples: posts.slice(0, 3).map((p) => ({
          platform: p.platform, publishedAt: p.publishedAt, mediaType: p.mediaType, caption: (p.content ?? "").slice(0, 120),
          hasThumbnail: !!p.thumbnailUrl, mediaItems: p.mediaItems?.length ?? 0, analytics: p.analytics, fields: Object.keys(p),
        })),
      });
    } catch (e) {
      out.push({ brand: b.name, error: e instanceof PostingError ? e.message : String(e) });
    }
  }
  return NextResponse.json({ from, brands: out });
});
