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
export function AdCanvas({ brand, variant: v, size, photo, logoOnLight, logoOnDark, motion = false, video = null }: Props) {
  const { w, h } = AD_SIZES[size];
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
  const long = v.hook.replace(/\*/g, "").length > 34 ? " ad-long" : "";
  // The note layout is light; the others sit on a photo or the brand colour.
  const onDark = v.layout !== "note" && !(v.layout === "proof" && inkOn(primary, dark) !== "#FFFFFF");
  const logo = onDark ? logoOnDark ?? logoOnLight : logoOnLight ?? logoOnDark;
  const mark = logo ? <img className="ad-logo" src={logo} alt={brand.name} /> : <span className="ad-word">{brand.name}</span>;
  const lightLogo = logoOnLight ?? logoOnDark;
  const lightMark = lightLogo ? <img className="ad-logo" src={lightLogo} alt={brand.name} /> : <span className="ad-word" style={{ color: dark }}>{brand.name}</span>;
  const pic = motion && video
    ? <video className="ad-photo ad-video" src={video} poster={photo ?? undefined} crossOrigin="anonymous" muted loop playsInline autoPlay preload="auto" />
    : photo && !broken ? <img ref={imgRef} className="ad-photo" src={viaApp(photo)} alt="" onError={() => setBroken(true)} />
    : <div className="ad-photo ad-nophoto"><span>{broken ? "The photo didn't load. Refresh the page, or choose another photo." : "Making the photo…"}</span></div>;
  const cta = <span className="ad-cta">{v.cta}<i aria-hidden="true">→</i></span>;
  const badge = v.badge ? <span className="ad-badge">{v.badge}</span> : null;
  const proof = v.proof ? <span className="ad-pf"><b aria-hidden="true">✓</b>{v.proof}</span> : null;
  const copy = (
    <div className="ad-copy">
      {v.layout !== "proof" && proof}
      <h1 className="ad-hook"><Md text={v.hook} words={motion} /></h1>
      {v.support && <p className="ad-support">{v.support}</p>}
      {cta}
    </div>
  );
  const cls = `ad ad-${size} ad-${v.layout}${long}${motion ? " ad-motion" : ""} ${lookClasses(brand.look)}`;

  if (v.layout === "split") {
    return (
      <div className={cls} style={vars}>
        <div className="ad-media">{pic}<div className="ad-mark ad-pill">{lightMark}</div>{badge}</div>
        <div className="ad-panel">{copy}</div>
      </div>
    );
  }
  if (v.layout === "proof") {
    return (
      <div className={cls} style={vars}>
        <div className="ad-mark">{mark}</div>
        {badge}
        <div className="ad-proofbox">
          <p className="ad-bigproof">{v.proof}</p>
          <h1 className="ad-hook"><Md text={v.hook} words={motion} /></h1>
          {v.support && <p className="ad-support">{v.support}</p>}
          {cta}
        </div>
        <div className="ad-media">{pic}</div>
      </div>
    );
  }
  if (v.layout === "note") {
    const avatar = logoOnLight ?? logoOnDark;
    return (
      <div className={cls} style={vars}>
        <div className="ad-card">
          <div className="ad-who">
            <span className="ad-avatar">{avatar ? <img src={avatar} alt="" /> : brand.name.slice(0, 1)}</span>
            <span><b>{brand.name}</b><small>{brand.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}</small></span>
          </div>
          {proof}
          <h1 className="ad-hook"><Md text={v.hook} words={motion} /></h1>
          {v.support && <p className="ad-support">{v.support}</p>}
          <div className="ad-media">{pic}{badge}</div>
          {cta}
        </div>
      </div>
    );
  }
  // hero
  return (
    <div className={cls} style={vars}>
      {pic}
      <div className="ad-shade" />
      <div className="ad-mark">{mark}</div>
      {badge}
      {copy}
    </div>
  );
}
