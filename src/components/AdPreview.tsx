"use client";
import { useEffect, useRef, useState } from "react";
import { AdCanvas } from "@/templates/AdCanvas";
import { ensureFonts } from "@/lib/export";
import { AD_SIZES, type AdSize, type AdVariant, type BrandProfile } from "@/lib/types";

/** One ad at its real size, scaled to the width of its box. `canvasRef` points at the full-size ad for export. */
export function ScaledAd(props: {
  brand: BrandProfile; variant: AdVariant; size: AdSize; photo: string | null; focus?: { x: number; y: number } | null;
  logoOnLight: string | null; logoOnDark: string | null; canvasRef?: React.Ref<HTMLDivElement>;
  motion?: boolean; video?: string | null; replayKey?: number | string;
}) {
  const { w, h } = AD_SIZES[props.size];
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => { ensureFonts([props.brand.fonts.display, props.brand.fonts.body]); }, [props.brand.fonts.display, props.brand.fonts.body]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / w));
    ro.observe(el);
    return () => ro.disconnect();
  }, [w]);
  return (
    <div className="thumb" ref={box} style={{ aspectRatio: `${w} / ${h}` }}>
      <div className="scaler" key={props.replayKey} style={{ transform: `scale(${scale})`, visibility: scale ? "visible" : "hidden" }}>
        <div ref={props.canvasRef}>
          <AdCanvas brand={props.brand} variant={props.variant} size={props.size} photo={props.photo} focus={props.focus} logoOnLight={props.logoOnLight} logoOnDark={props.logoOnDark} motion={props.motion} video={props.video} />
        </div>
      </div>
    </div>
  );
}
