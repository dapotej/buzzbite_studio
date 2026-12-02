import "server-only";
import { neon } from "@neondatabase/serverless";
import { pickStockPhoto } from "./ai";
import type { Brand, Credit, PostSpec } from "./types";

// Real photos from Unsplash for posts. The planner writes a short search for each photo post;
// Buzzbite searches, Claude picks the one that fits the post and the brand (whole faces, no text,
// not used by this brand before), and the photo is kept with its photographer's credit. Following
// Unsplash's API rules: images are hotlinked from Unsplash, the download is reported, and the
// photographer is credited with a link back.

const sql = () => neon(process.env.DATABASE_URL!);
const API = "https://api.unsplash.com";
const UTM = "utm_source=buzzbite&utm_medium=referral";

export const stockConfigured = () => !!process.env.UNSPLASH_ACCESS_KEY;

type UPhoto = {
  id: string; width: number; height: number; alt_description: string | null; description: string | null;
  urls: { raw: string; small: string };
  links: { html: string; download_location: string };
  user: { name: string; links: { html: string } };
};

async function unsplash<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Client-ID ${process.env.UNSPLASH_ACCESS_KEY}`, "Accept-Version": "v1" } });
  if (!res.ok) throw new Error(`Unsplash ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

/** Whether this post should try a real photo before an AI one. */
export function wantsStock(brand: Brand, spec: PostSpec): boolean {
  const mode = brand.settings.photoSource;
  // Photos of the brand's own product must be made from its product photos, never stock.
  if (!stockConfigured() || mode === "ai" || spec.showsProduct) return false;
  if (mode === "stock") return true;
  return !spec.illustrated && !!spec.stockQuery.trim();
}

export type StockPick = { id: string; url: string; credit: Credit; description: string };

/**
 * Searches Unsplash for the post's photo and lets Claude choose. Returns null when nothing fits, so
 * the caller can make an AI photo instead. The chosen photo is saved to the brand's media.
 */
export async function findStockPhoto(brand: Brand, spec: PostSpec, title: string, postId: string | null): Promise<StockPick | null> {
  const query = (spec.stockQuery.trim() || title).slice(0, 80);
  const found = await unsplash<{ results: UPhoto[] }>(`/search/photos?query=${encodeURIComponent(query)}&per_page=20&orientation=portrait&content_filter=high`);
  const used = new Set(((await sql()`select credit->>'id' as id from media where brand_id = ${brand.id} and source = 'stock' and credit is not null`) as { id: string }[]).map((r) => r.id));
  const options = found.results.filter((p) => !used.has(p.id)).slice(0, 8);
  console.log(`stock: "${query}" → ${found.results.length} results, ${options.length} unused`);
  if (!options.length) return null;
  const pick = await pickStockPhoto(brand.profile, { title, headline: spec.headline, scene: spec.imagePrompt, query }, options.map((p) => `${p.urls.small}`));
  if (pick < 0 || pick >= options.length) { console.log(`stock: none of ${options.length} photos fitted "${query}"`); return null; }
  const p = options[pick];
  // Unsplash asks apps to report each use of a photo.
  const dl = new URL(p.links.download_location);
  await unsplash(`${dl.pathname}${dl.search}`).catch(() => {});
  const url = `${p.urls.raw}${p.urls.raw.includes("?") ? "&" : "?"}w=1600&q=80&fm=jpg&fit=max`;
  const credit: Credit = { id: p.id, name: p.user.name, profile: `${p.user.links.html}?${UTM}`, page: `${p.links.html}?${UTM}` };
  const description = (p.alt_description || p.description || query).slice(0, 300);
  const [row] = await sql()`insert into media (brand_id, post_id, role, kind, status, source, url, description, credit)
    values (${brand.id}, ${postId}, 'image', 'image', 'ready', 'stock', ${url}, ${description}, ${JSON.stringify(credit)}::jsonb) returning id`;
  return { id: row.id as string, url, credit, description };
}
