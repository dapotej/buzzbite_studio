"use client";
import { useState } from "react";
import { ScaledPost } from "./PostThumb";
import type { BrandProfile, PostSpec } from "@/lib/types";

/** One post on a free-post pack page: the design (with arrows for a carousel) and its caption. */
export function PackPost(props: { brand: BrandProfile; spec: PostSpec; logoOnLight: string | null; logoOnDark: string | null; caption: string }) {
  const slides = props.spec.template === "carousel" ? Math.max(1, props.spec.slides.length) : 1;
  const [slide, setSlide] = useState(0);
  const [more, setMore] = useState(false);
  const long = props.caption.length > 220;
  return (
    <figure className="pack-post">
      <ScaledPost brand={props.brand} spec={props.spec} logoOnLight={props.logoOnLight} logoOnDark={props.logoOnDark} slide={slide} />
      {slides > 1 && (
        <div className="pack-slides">
          <button type="button" aria-label="Previous slide" disabled={slide === 0} onClick={() => setSlide(slide - 1)}>←</button>
          <span>{slide + 1} / {slides}</span>
          <button type="button" aria-label="Next slide" disabled={slide === slides - 1} onClick={() => setSlide(slide + 1)}>→</button>
        </div>
      )}
      <figcaption>
        {long && !more ? <>{props.caption.slice(0, 220).trimEnd()}… <button type="button" className="linkbtn" onClick={() => setMore(true)}>more</button></> : props.caption}
      </figcaption>
    </figure>
  );
}
