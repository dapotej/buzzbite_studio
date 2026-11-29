"use client";
import { useEffect, useMemo, useState } from "react";
import type { LibraryItem } from "@/lib/types";

const thumb = (m: LibraryItem) => {
  const src = m.kind === "video" ? m.poster_url : m.url;
  return src ? `/_next/image?url=${encodeURIComponent(src)}&w=384&q=70` : "";
};
type Filter = "all" | "photos" | "videos" | "uploads";
const FILTERS: [Filter, string][] = [["all", "All"], ["photos", "Photos"], ["videos", "Videos"], ["uploads", "Your uploads"]];

/** A grid of the brand's photos and clips to choose from, in a sheet. `null` means "let Buzzbite make a photo". */
export function MediaPicker({ items, open, onClose, onPick, allowNew, title = "Choose a photo or video" }: {
  items: LibraryItem[]; open: boolean; onClose: () => void; onPick: (item: LibraryItem | null) => void; allowNew?: boolean; title?: string;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const shown = useMemo(() => items.filter((m) =>
    filter === "photos" ? m.kind === "image" : filter === "videos" ? m.kind === "video" : filter === "uploads" ? m.source === "upload" : true), [items, filter]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="dialog-back" role="presentation" onClick={onClose}>
      <div className="card dialog picker" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <strong>{title}</strong>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
        </div>
        <div className="mfilters" role="group" aria-label="Show" style={{ margin: 0 }}>
          {FILTERS.map(([id, label]) => <button key={id} type="button" className={`pill ${filter === id ? "is-on" : ""}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
        </div>
        <div className="picker-grid">
          {allowNew && filter === "all" && (
            <button type="button" className="pick pick-new" onClick={() => onPick(null)}>
              <span className="pick-img pick-plus" aria-hidden="true">+</span>
              <span className="pick-cap">Buzzbite makes a new photo</span>
            </button>
          )}
          {shown.map((m) => (
            <button key={m.id} type="button" className="pick" onClick={() => onPick(m)} title={m.description}>
              <span className="pick-img">
                <img src={thumb(m)} alt="" loading="lazy" />
                {m.kind === "video" && <span className="pic-play" aria-hidden="true">▶</span>}
                {m.source === "upload" && <span className="pick-tag">Yours</span>}
              </span>
              <span className="pick-cap">{m.description || (m.kind === "video" ? "Video" : "Photo")}</span>
            </button>
          ))}
          {shown.length === 0 && <p className="small muted">Nothing here yet. Upload photos and clips on the Photos &amp; video page.</p>}
        </div>
      </div>
    </div>
  );
}

/** The chosen photo or clip, shown as a thumbnail with a button to change it. */
export function MediaChoice({ item, onChange, emptyLabel }: { item: LibraryItem | null; onChange: () => void; emptyLabel: string }) {
  return (
    <button type="button" className="mchoice" onClick={onChange}>
      <span className="mchoice-img">
        {item ? <img src={thumb(item)} alt="" /> : <span aria-hidden="true">+</span>}
        {item?.kind === "video" && <span className="pic-play" aria-hidden="true">▶</span>}
      </span>
      <span className="mchoice-text">
        <strong>{item ? (item.kind === "video" ? "Your video" : item.source === "upload" ? "Your photo" : "Photo from your library") : emptyLabel}</strong>
        <span>{item ? item.description || "" : "Or choose one of your own photos or videos"}</span>
      </span>
      <span className="mchoice-btn">Change</span>
    </button>
  );
}
