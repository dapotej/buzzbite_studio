import { notFound } from "next/navigation";
import { AdSetView } from "@/components/AdSetView";
import { Shell } from "@/components/Shell";
import { getAdSet, mediaLibrary } from "@/lib/db";
import { loadBrandPage } from "@/lib/page";

export const dynamic = "force-dynamic";

export default async function AdSetPage({ params }: { params: Promise<{ id: string; adId: string }> }) {
  const { id, adId } = await params;
  const { brand, brands, reviewCount } = await loadBrandPage(id);
  const [ad, library] = await Promise.all([getAdSet(adId), mediaLibrary(id)]);
  if (!ad || ad.brand_id !== id) notFound();
  const photos = library.filter((m) => m.status === "ready" && (m.kind === "image" || m.poster_url) && !m.older);
  return (
    <Shell brand={brand} brands={brands} current="ads" reviewCount={reviewCount}>
      <AdSetView brand={brand} initial={ad} photos={photos} />
    </Shell>
  );
}
