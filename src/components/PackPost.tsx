"use client";
import { useEffect, useRef, useState } from "react";
import { ExplainerPlayer } from "./ExplainerPlayer";
import { ScaledPost } from "./PostThumb";
import { isExplainer, type BrandProfile, type PostSpec } from "@/lib/types";

type Props = { brand: BrandProfile; spec: PostSpec; logoOnLight: string | null; logoOnDark: string | null; caption: string };

const KIND: Record<string, string> = { carousel: "Carousel", explainer: "Explainer video", reel: "Reel" };

/**
 * One post on a free-post pack page. Every tile is the same 4:5 shape (an explainer sits in a
 * 4:5 frame in the brand's dark colour), and any post opens larger in a lightbox.
 */
export function PackPost(props: Props) {
  const slides = props.spec.template === "carousel" ? Math.max(1, props.spec.slides.length) : 1;
  const [slide, setSlide] = useState(0);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(false);
  const video = isExplainer(props.spec);
  const long = props.caption.length > 220;
  const label = KIND[props.spec.template] ?? "Post";
  return (
    <figure className="pack-post">
      <div className="pack-tile" style={video ? { background: props.brand.colors.dark || "#111" } : undefined}>
        {video
          // Only one player at a time, so the tile's sound never plays under the enlarged one.
          ? (open ? null : <ExplainerPlayer spec={props.spec} brand={props.brand} logo={props.logoOnLight ?? props.logoOnDark} />)
          : <button type="button" className="pack-tile-open" onClick={() => setOpen(true)} aria-label={`Enlarge this ${label.toLowerCase()}`}>
              <ScaledPost brand={props.brand} spec={props.spec} logoOnLight={props.logoOnLight} logoOnDark={props.logoOnDark} slide={slide} />
            </button>}
        <button type="button" className="pack-zoom" onClick={() => setOpen(true)} aria-label={`Enlarge this ${label.toLowerCase()}`}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>
      {props.spec.media?.credit && <Credit spec={props.spec} />}
      {slides > 1 && <Slides slide={slide} slides={slides} setSlide={setSlide} />}
      <figcaption>
        {long && !more ? <>{props.caption.slice(0, 220).trimEnd()}… <button type="button" className="linkbtn" onClick={() => setMore(true)}>more</button></> : props.caption}
      </figcaption>
      {open && <Lightbox {...props} label={label} slide={slide} slides={slides} setSlide={setSlide} close={() => setOpen(false)} />}
    </figure>
  );
}

function Credit({ spec }: { spec: PostSpec }) {
  const c = spec.media?.credit;
  if (!c) return null;
  return <span className="pack-credit">Photo by <a href={c.profile} target="_blank" rel="noreferrer">{c.name}</a> on <a href="https://unsplash.com/?utm_source=buzzbite&utm_medium=referral" target="_blank" rel="noreferrer">Unsplash</a></span>;
}

function Slides({ slide, slides, setSlide }: { slide: number; slides: number; setSlide: (n: number) => void }) {
  return (
    <div className="pack-slides">
      <button type="button" aria-label="Previous slide" disabled={slide === 0} onClick={() => setSlide(slide - 1)}>←</button>
      <span>{slide + 1} / {slides}</span>
      <button type="button" aria-label="Next slide" disabled={slide === slides - 1} onClick={() => setSlide(slide + 1)}>→</button>
    </div>
  );
}

function Lightbox(props: Props & { label: string; slide: number; slides: number; setSlide: (n: number) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = isExplainer(props.spec);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    d.showModal();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowLeft" && props.slide > 0) props.setSlide(props.slide - 1);
    if (e.key === "ArrowRight" && props.slide < props.slides - 1) props.setSlide(props.slide + 1);
  }
  return (
    <dialog
      ref={dialog}
      className="pack-lb"
      aria-label={props.label}
      onClose={props.close}
      onKeyDown={onKey}
      // A click on the dark backdrop (the dialog itself, outside its box) closes it.
      onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}
    >
      <div className="pack-lb-box">
        <div className={video ? "pack-lb-media pack-lb-video" : "pack-lb-media"}>
          {video
            ? <ExplainerPlayer spec={props.spec} brand={props.brand} logo={props.logoOnLight ?? props.logoOnDark} />
            : <ScaledPost brand={props.brand} spec={props.spec} logoOnLight={props.logoOnLight} logoOnDark={props.logoOnDark} slide={props.slide} badge={false} />}
          {props.slides > 1 && <Slides slide={props.slide} slides={props.slides} setSlide={props.setSlide} />}
        </div>
        <div className="pack-lb-text">
          <span className="pack-label">{props.label}</span>
          <p>{props.caption}</p>
          <Credit spec={props.spec} />
        </div>
        <button type="button" className="pack-lb-close" onClick={() => dialog.current?.close()} aria-label="Close">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
        </button>
      </div>
    </dialog>
  );
}
