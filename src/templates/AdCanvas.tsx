"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { inkOn, lookClasses } from "./PostCanvas";
import { AD_SIZES, type AdSize, type AdVariant, type BrandProfile } from "@/lib/types";

/** Stored photos load through the app's own image route: same site, so the browser never blocks them, and resized. */
const viaApp = (src: string) => (/^https:\/\/[^/]+\.public\.blob\.vercel-storage\.com\//.test(src) ? `/_next/image?url=${encodeURIComponent(src)}&w=1080&q=85` : src);

/** Renders *highlighted* words as accent spans; for motion, every word is its own span so words can arrive one by one. */
function Md({ text, words = false }: { text: string; words?: boolean }) {
  const parts = (text || "").split(/(\*[^*]+\*)/g).filter(Boolean);
  let n = 0;
  const split = (t: string) => !words ? t : t.split(/(\s+)/).map((w, j) => (/^\s+$/.test(w) || !w ? w : <span key={j} className="w" style={{ "--i": n++ } as CSSProperties}>{w}</span>));
  return <>{parts.map((p, i) => (p.startsWith("*") && p.endsWith("*") ? <span key={i} className="acc">{split(p.slice(1, -1))}</span> : <span key={i}>{split(p)}</span>))}</>;
}

type Props = {
  brand: BrandProfile;
  variant: AdVariant;
  size: AdSize;
  photo: string | null;
  /** Where to crop the photo so faces and products stay in view (% of width and height). */
  focus?: { x: number; y: number } | null;
  logoOnLight: string | null;
  logoOnDark: string | null;
  /** The animated version: the photo drifts, words arrive one by one, the button pops (exported as MP4). */
  motion?: boolean;
  /** A clip to play behind the ad instead of the photo (animated version only; the still uses the photo). */
  video?: string | null;
};

/**
 * One ad, drawn at its real pixel size (1080×1080, 1080×1350, 1080×1920 or 1200×628) and scaled
 * for preview. Sizes share one unit (--u) so type keeps its proportions; Story keeps text out of
 * the top 14% and bottom 35%, where Instagram and Facebook put their own buttons.
 */
export function AdCanvas({ brand, variant: v, size, photo, focus = null, logoOnLight, logoOnDark, motion = false, video = null }: Props) {
  const { w, h } = AD_SIZES[size];
  // Crop round the faces and product, not the middle: ad sizes run from square to tall story to wide link.
  const crop: CSSProperties | undefined = focus ? { objectPosition: `${focus.x}% ${focus.y}%` } : undefined;
  const [broken, setBroken] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  // A photo that failed before the page's script loaded never fires onError: check it once mounted.
  useEffect(() => {
    setBroken(false);
    const i = imgRef.current;
    if (i && i.complete && i.naturalWidth === 0) setBroken(true);
  }, [photo]);
  const { primary, dark, light } = brand.colors;
  const sup = (brand.colors.supporting ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  const accent = sup[0] ?? primary;
  const vars = {
    width: w, height: h,
    "--u": Math.min(w, h) / 1080,
    "--p": primary, "--on-p": inkOn(primary, dark), "--dark": dark, "--light": light,
    "--a": accent, "--on-a": inkOn(accent, dark),
    "--display": `'${brand.fonts.display}', 'Poppins', system-ui, sans-serif`,
    "--body": `'${brand.fonts.body}', 'Inter', system-ui, sans-serif`,
  } as CSSProperties;
  const long = v.hook.replace(/\*/g, "").length > 34 ? " cr-long" : "";
  // The note layout is light; the others sit on a photo or the brand colour.
  const onDark = v.layout !== "note" && !(v.layout === "proof" && inkOn(primary, dark) !== "#FFFFFF");
  const logo = onDark ? logoOnDark ?? logoOnLight : logoOnLight ?? logoOnDark;
  const mark = logo ? <img className="cr-logo" src={logo} alt={brand.name} /> : <span className="cr-word">{brand.name}</span>;
  const lightLogo = logoOnLight ?? logoOnDark;
  const lightMark = lightLogo ? <img className="cr-logo" src={lightLogo} alt={brand.name} /> : <span className="cr-word" style={{ color: dark }}>{brand.name}</span>;
  const pic = motion && video
    ? <video className="cr-photo cr-video" src={video} poster={photo ?? undefined} crossOrigin="anonymous" muted loop playsInline autoPlay preload="auto" style={crop} />
    : photo && !broken ? <img ref={imgRef} className="cr-photo" src={viaApp(photo)} alt="" onError={() => setBroken(true)} style={crop} />
    : <div className="cr-photo cr-nophoto"><span>{broken ? "The photo didn't load. Refresh the page, or choose another photo." : "Making the photo…"}</span></div>;
  const cta = <span className="cr-cta">{v.cta}<i aria-hidden="true">→</i></span>;
  const badge = v.badge ? <span className="cr-badge">{v.badge}</span> : null;
  const proof = v.proof ? <span className="cr-pf"><b aria-hidden="true">✓</b>{v.proof}</span> : null;
  const copy = (
    <div className="cr-copy">
      {v.layout !== "proof" && proof}
      <h1 className="cr-hook"><Md text={v.hook} words={motion} /></h1>
      {v.support && <p className="cr-support">{v.support}</p>}
      {cta}
    </div>
  );
  const cls = `cr cr-${size} cr-${v.layout}${long}${motion ? " cr-motion" : ""} ${lookClasses(brand.look)}`;

  if (v.layout === "split") {
    return (
      <div className={cls} style={vars}>
        <div className="cr-media">{pic}<div className="cr-mark cr-pill">{lightMark}</div>{badge}</div>
        <div className="cr-panel">{copy}</div>
      </div>
    );
  }
  if (v.layout === "proof") {
    return (
      <div className={cls} style={vars}>
        <div className="cr-mark">{mark}</div>
        {badge}
        <div className="cr-proofbox">
          <p className="cr-bigproof">{v.proof}</p>
          <h1 className="cr-hook"><Md text={v.hook} words={motion} /></h1>
          {v.support && <p className="cr-support">{v.support}</p>}
          {cta}
        </div>
        <div className="cr-media">{pic}</div>
      </div>
    );
  }
  if (v.layout === "note") {
    const avatar = logoOnLight ?? logoOnDark;
    return (
      <div className={cls} style={vars}>
        <div className="cr-card">
          <div className="cr-who">
            <span className="cr-avatar">{avatar ? <img src={avatar} alt="" /> : brand.name.slice(0, 1)}</span>
            <span><b>{brand.name}</b><small>{brand.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}</small></span>
          </div>
          {proof}
          <h1 className="cr-hook"><Md text={v.hook} words={motion} /></h1>
          {v.support && <p className="cr-support">{v.support}</p>}
          <div className="cr-media">{pic}{badge}</div>
          {cta}
        </div>
      </div>
    );
  }
  // hero
  return (
    <div className={cls} style={vars}>
      {pic}
      <div className="cr-shade" />
      <div className="cr-mark">{mark}</div>
      {badge}
      {copy}
    </div>
  );
}
