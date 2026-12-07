"use client";
import { useState } from "react";
import { ExplainerPlayer } from "./ExplainerPlayer";
import { ScaledPost } from "./PostThumb";
import { isExplainer, type BrandProfile, type PostSpec } from "@/lib/types";

/** One post on a free-post pack page: the design (arrows for a carousel, a player for an explainer) and its caption. */
export function PackPost(props: { brand: BrandProfile; spec: PostSpec; logoOnLight: string | null; logoOnDark: string | null; caption: string }) {
  const slides = props.spec.template === "carousel" ? Math.max(1, props.spec.slides.length) : 1;
  const [slide, setSlide] = useState(0);
  const [more, setMore] = useState(false);
  const long = props.caption.length > 220;
  return (
    <figure className="pack-post">
      {isExplainer(props.spec)
        ? <div className="pack-explainer"><ExplainerPlayer spec={props.spec} brand={props.brand} logo={props.logoOnLight ?? props.logoOnDark} /></div>
        : <ScaledPost brand={props.brand} spec={props.spec} logoOnLight={props.logoOnLight} logoOnDark={props.logoOnDark} slide={slide} />}
      {props.spec.media?.credit && (
        <span className="pack-credit">Photo by <a href={props.spec.media.credit.profile} target="_blank" rel="noreferrer">{props.spec.media.credit.name}</a> on <a href="https://unsplash.com/?utm_source=buzzbite&utm_medium=referral" target="_blank" rel="noreferrer">Unsplash</a></span>
      )}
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
