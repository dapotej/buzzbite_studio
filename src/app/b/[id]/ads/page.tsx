import { AdsStudio } from "@/components/AdsStudio";
import { Shell } from "@/components/Shell";
import { requireSession } from "@/lib/accounts";
import { getPost, listAdSets, mediaLibrary } from "@/lib/db";
import { planOf, usageFor } from "@/lib/limits";
import { loadBrandPage } from "@/lib/page";
import { isUnlimited } from "@/lib/plans";

export const dynamic = "force-dynamic";

export default async function AdsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ post?: string }> }) {
  const { id } = await params;
  const q = await searchParams;
  const { brand, brands, reviewCount } = await loadBrandPage(id);
  const s = await requireSession();
  const [ads, library, usage] = await Promise.all([listAdSets(id), mediaLibrary(id), usageFor(s.workspace.id)]);
  const post = q.post && /^[0-9a-f-]{36}$/.test(q.post) ? await getPost(q.post) : null;
  const plan = planOf(s);
  const allowance = isUnlimited(plan.ads) ? "" : `${Math.max(0, plan.ads - usage.ads)} of ${plan.ads} ad sets left this month.`;
  const photos = library.filter((m) => m.status === "ready" && (m.kind === "image" || m.poster_url) && !m.older);
  return (
    <Shell brand={brand} brands={brands} current="ads" reviewCount={reviewCount}>
      <AdsStudio brand={brand} ads={ads} photos={photos} allowance={allowance} fromPost={post && post.brand_id === id ? { id: post.id, title: post.title } : undefined} />
    </Shell>
  );
}
