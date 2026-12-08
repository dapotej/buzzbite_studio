"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ScaledPost } from "@/components/PostThumb";
import { ReelPlayer } from "@/components/ReelPlayer";
import { ExplainerPlayer } from "@/components/ExplainerPlayer";
import { PLATFORM_NAMES, isExplainer, isReel, type Platform } from "@/lib/types";
import type { AdminContent } from "@/lib/db";

type Item = AdminContent["posts"][number];

const kindOf = (p: Item) =>
  p.spec.talk ? "UGC-style video" : ({ carousel: "Carousel", reel: "Reel", explainer: "Explainer", video: "Video clip" } as Record<string, string>)[p.spec.template] ?? "Photo or graphic";
const STATUS: Record<string, string> = { making: "Being made", review: "To review", approved: "Approved", posted: "Posted" };
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");

/** Internal: customers' posts as a grid of thumbnails; any post opens read-only in a viewer. */
export function ContentGallery({ posts, brands, showCustomer = true }: { posts: Item[]; brands: AdminContent["brands"]; showCustomer?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!posts.length) return <p className="adm-empty" style={{ padding: 20 }}>No posts match.</p>;
  return (
    <>
      <div className="adm-content-grid">
        {posts.map((p, i) => {
          const b = brands[p.brand_id];
          return (
            <button key={p.id} type="button" className="adm-content-tile" onClick={() => setOpen(i)}>
              <span className="adm-content-thumb">
                {b ? <ScaledPost brand={b.profile} spec={p.spec} logoOnLight={b.logo_on_light} logoOnDark={b.logo_on_dark} animate={false} /> : null}
                {(p.issue || p.publishing.state === "failed") && <span className="adm-content-flag">Problem</span>}
              </span>
              <span className="adm-content-meta">
                <b>{p.title || p.spec.headline.replace(/\*/g, "") || "Untitled"}</b>
                <span>{kindOf(p)} · {STATUS[p.status] ?? p.status}</span>
                <span>{showCustomer ? `${p.workspace} · ` : ""}{b?.name ?? ""}</span>
              </span>
            </button>
          );
        })}
      </div>
      {open !== null && posts[open] && (
        <Viewer
          post={posts[open]} brand={brands[posts[open].brand_id]} showCustomer={showCustomer}
          prev={open > 0 ? () => setOpen(open - 1) : null} next={open < posts.length - 1 ? () => setOpen(open + 1) : null}
          close={() => setOpen(null)}
        />
      )}
    </>
  );
}

function Viewer({ post: p, brand: b, showCustomer, prev, next, close }: { post: Item; brand: AdminContent["brands"][string] | undefined; showCustomer: boolean; prev: (() => void) | null; next: (() => void) | null; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [slide, setSlide] = useState(0);
  const slides = p.spec.template === "carousel" ? Math.max(1, p.spec.slides.length) : 1;
  useEffect(() => { setSlide(0); }, [p.id]);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);
  const captions = (["instagram", "linkedin", "tiktok"] as Platform[]).map((pl) => [pl, p[pl]] as const).filter(([, c]) => c);
  const logo = b ? b.logo_on_light ?? b.logo_on_dark : null;
  return (
    <dialog ref={dialog} className="adm-viewer" onClose={close} onKeyDown={(e) => { if (e.key === "ArrowLeft" && prev) prev(); if (e.key === "ArrowRight" && next) next(); }}>
      <div className="adm-viewer-media">
        {!b ? <p>Brand missing.</p>
          : isExplainer(p.spec) ? <ExplainerPlayer key={p.id} spec={p.spec} brand={b.profile} logo={logo} />
          : isReel(p.spec) ? <ReelPlayer key={p.id} spec={p.spec} brand={b.profile} logo={b.logo_on_dark ?? b.logo_on_light} />
          : <ScaledPost key={p.id} brand={b.profile} spec={p.spec} logoOnLight={b.logo_on_light} logoOnDark={b.logo_on_dark} slide={slide} />}
        {slides > 1 && (
          <div className="adm-viewer-slides">
            <button type="button" disabled={slide === 0} onClick={() => setSlide(slide - 1)} aria-label="Previous slide">←</button>
            <span>Slide {slide + 1} of {slides}</span>
            <button type="button" disabled={slide === slides - 1} onClick={() => setSlide(slide + 1)} aria-label="Next slide">→</button>
          </div>
        )}
      </div>
      <div className="adm-viewer-info">
        <div className="adm-viewer-top">
          <span className="adm-note" style={{ padding: 0 }}>View only</span>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="adm-btn" disabled={!prev} onClick={() => prev?.()} aria-label="Previous post">←</button>
            <button type="button" className="adm-btn" disabled={!next} onClick={() => next?.()} aria-label="Next post">→</button>
            <button type="button" className="adm-btn" onClick={() => dialog.current?.close()} aria-label="Close">✕</button>
          </div>
        </div>
        <h2>{p.title || p.spec.headline.replace(/\*/g, "") || "Untitled"}</h2>
        <dl className="adm-viewer-facts">
          {showCustomer && <><dt>Customer</dt><dd><Link href={`/admin/workspaces/${p.workspace_id}`}>{p.workspace}</Link></dd></>}
          <dt>Brand</dt><dd>{b?.name ?? "–"}</dd>
          <dt>Type</dt><dd>{kindOf(p)}</dd>
          <dt>Status</dt><dd>{STATUS[p.status] ?? p.status}{p.publishing.state ? ` · publishing ${p.publishing.state}` : ""}</dd>
          <dt>For</dt><dd>{day(p.publish_on)}</dd>
          <dt>Made</dt><dd>{day(p.created_at)}</dd>
        </dl>
        {(p.issue || p.publishing.error) && <p className="adm-viewer-issue">{p.issue || p.publishing.error}</p>}
        {Object.entries(p.publishing.urls ?? {}).filter(([, u]) => u).length > 0 && (
          <p className="adm-viewer-links">{Object.entries(p.publishing.urls).filter(([, u]) => u).map(([pl, u]) => <a key={pl} href={u!} target="_blank" rel="noreferrer">View on {PLATFORM_NAMES[pl as Platform]} ↗</a>)}</p>
        )}
        {captions.map(([pl, c]) => (
          <div key={pl} className="adm-viewer-caption"><h3>{PLATFORM_NAMES[pl]} caption</h3><p>{c}</p></div>
        ))}
        {!captions.length && <p className="adm-note" style={{ padding: 0 }}>No captions yet.</p>}
      </div>
    </dialog>
  );
}
