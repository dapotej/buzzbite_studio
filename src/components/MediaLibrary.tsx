"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useMedia } from "./useMedia";
import type { Brand, LibraryItem } from "@/lib/types";

type Filter = "all" | "uploads" | "photos" | "videos" | "unused";
const FILTERS: [Filter, string][] = [["all", "All"], ["uploads", "Your uploads"], ["photos", "Photos"], ["videos", "Videos"], ["unused", "Not in a post"]];

export function MediaLibrary({ brand, initial }: { brand: Brand; initial: LibraryItem[] }) {
  const lib = useMedia(brand.id, initial);
  const router = useRouter();
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [showOlder, setShowOlder] = useState(false);
  const [open, setOpen] = useState<LibraryItem | null>(null);

  const older = useMemo(() => lib.items.filter((m) => m.older), [lib.items]);
  const shown = useMemo(() => lib.items.filter((m) => {
    if (m.older && !showOlder) return false;
    if (filter === "uploads") return m.source === "upload";
    if (filter === "photos") return m.kind === "image";
    if (filter === "videos") return m.kind === "video";
    if (filter === "unused") return !m.usedBy && m.status === "ready";
    return true;
  }), [lib.items, filter, showOlder]);

  // Keep the open item in step with the list (its description arrives a few seconds after upload).
  useEffect(() => { if (open) setOpen(lib.items.find((m) => m.id === open.id) ?? null); }, [lib.items]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy("upload");
    await lib.uploadFiles(files, (name, pct) => setProgress(`${name} ${Math.round(pct)}%`));
    setProgress(""); setBusy(null);
  }
  async function makePhoto(e: React.FormEvent) {
    e.preventDefault();
    setBusy("image");
    if (await lib.generate({ kind: "image", brief })) setBrief("");
    setBusy(null);
  }
  async function animate(m: LibraryItem) {
    setBusy("animate");
    if (await lib.generate({ kind: "video", brief: "", sourceId: m.id })) setOpen(null);
    setBusy(null);
  }
  async function makePost(m: LibraryItem) {
    setBusy("post");
    lib.setError("");
    const res = await fetch(`/api/brands/${brand.id}/posts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mediaId: m.id }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { lib.setError(data.error ?? "Could not write the post."); setBusy(null); return; }
    router.push(`/b/${brand.id}/review?post=${data.id}`);
  }
  async function remove(m: LibraryItem) {
    if (!confirm(m.source === "upload" ? "Delete this upload? This can't be undone." : "Delete this file?")) return;
    setBusy("delete");
    if (await lib.remove(m.id)) setOpen(null);
    setBusy(null);
  }
  async function clearOlder() {
    if (!confirm(`Delete ${older.length} older version${older.length === 1 ? "" : "s"}? No post uses them.`)) return;
    setBusy("older");
    await lib.removeOlder(older.map((m) => m.id));
    setShowOlder(false);
    setBusy(null);
  }

  return (
    <div className="wrap">
      <div className="head">
        <div>
          <h1 className="title">Photos &amp; video</h1>
          <p className="sub">Your own photos and clips make the strongest posts. Buzzbite builds posts around the ones you upload, and you can start a post from any of them.</p>
        </div>
        <label className="btn" htmlFor="media-files">{busy === "upload" ? "Uploading…" : "Upload photos or clips"}</label>
        <input id="media-files" type="file" multiple hidden accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/x-m4v,video/webm,.mov,.mp4,.m4v" onChange={(e) => onFiles(e.target.files)} disabled={busy === "upload"} />
      </div>
      <form className="card gen" onSubmit={makePhoto}>
        <input type="text" aria-label="Describe a photo" value={brief} maxLength={1000} onChange={(e) => setBrief(e.target.value)} placeholder="Describe a photo, e.g. a busy airport arrivals hall at dusk" />
        <button className="btn btn-ink" type="submit" disabled={busy !== null || brief.trim().length < 3}>{busy === "image" ? "Starting…" : "Create photo"}</button>
      </form>
      {progress && <p className="small muted">{progress}</p>}
      {lib.error && !open && <p className="error" role="alert">{lib.error}</p>}

      <div className="mfilters" role="group" aria-label="Show">
        {FILTERS.map(([id, label]) => (
          <button key={id} type="button" className={`pill ${filter === id ? "is-on" : ""}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>
      {older.length > 0 && (
        <div className="mold">
          <span>{older.length} older version{older.length === 1 ? "" : "s"} of photos and clips that posts no longer use {showOlder ? "are shown, marked Older." : "are hidden."}</span>
          <button type="button" className="btn btn-ghost" onClick={() => setShowOlder((v) => !v)}>{showOlder ? "Hide them" : "Show them"}</button>
          <button type="button" className="btn btn-ghost btn-danger" onClick={clearOlder} disabled={busy !== null}>{busy === "older" ? "Deleting…" : "Delete them"}</button>
        </div>
      )}

      {shown.length === 0 ? (
        <div className="empty">
          <strong>{lib.items.length ? "Nothing matches" : "Nothing here yet"}</strong>
          {lib.items.length ? "Try another filter." : "Photos and videos appear here as Buzzbite creates posts. Upload your own photos and clips and Buzzbite will build posts around them."}
        </div>
      ) : (
        <div className="lib">
          {shown.map((m) => (
            <button key={m.id} type="button" className="mtile" onClick={() => m.status === "ready" && setOpen(m)} disabled={m.status !== "ready"} aria-label={`Open ${m.description || (m.kind === "video" ? "video" : "photo")}`}>
              {m.status === "pending" ? (
                <div className="pic pending">{m.kind === "video" ? "Making the video… (1–3 min)" : "Creating the photo… (about 20 s)"}</div>
              ) : m.kind === "video" ? (
                <span className="pic-wrap">
                  {m.poster_url ? <img className="pic" src={m.poster_url} alt="" /> : <video className="pic" src={`${m.url!}#t=0.5`} muted playsInline preload="metadata" />}
                  <span className="pic-play" aria-hidden="true">▶</span>
                </span>
              ) : (
                <img className="pic" src={m.url!} alt="" loading="lazy" />
              )}
              <span className="row" style={{ gap: 6 }}>
                {m.source === "upload" ? <span className="chip chip-acc">Your upload</span> : <span className="chip">AI</span>}
                {m.kind === "video" && <span className="chip">Video</span>}
                {m.usedBy ? <span className="chip">In a post</span> : m.older ? <span className="chip">Older</span> : null}
              </span>
              <span className="mdesc">{m.description}</span>
            </button>
          ))}
        </div>
      )}

      {open && (
        <div className="dialog-back" role="presentation" onClick={() => busy === null && setOpen(null)}>
          <div className="card dialog mview" role="dialog" aria-modal="true" aria-label="Photo or clip" onClick={(e) => e.stopPropagation()}>
            {open.kind === "video"
              ? <video className="mview-pic" src={open.url!} poster={open.poster_url ?? undefined} controls playsInline autoPlay muted loop />
              : <img className="mview-pic" src={open.url!} alt={open.description} />}
            <div className="stack" style={{ gap: 6 }}>
              <span className="row" style={{ gap: 6 }}>
                {open.source === "upload" ? <span className="chip chip-acc">Your upload</span> : <span className="chip">Made by Buzzbite</span>}
                <span className="chip">{open.kind === "video" ? "Video" : "Photo"}</span>
              </span>
              <p className="small">{open.description || "No description."}</p>
              {open.usedBy
                ? <p className="small muted">Used in <Link href={`/b/${brand.id}/review?post=${open.usedBy.postId}`}>{open.usedBy.title || "a post"}</Link></p>
                : <p className="small muted">{open.older ? "An older version: no post uses it any more." : "Not in a post yet."}</p>}
            </div>
            {lib.error && <p className="error" role="alert">{lib.error}</p>}
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn btn-ink" type="button" onClick={() => makePost(open)} disabled={busy !== null}>{busy === "post" ? "Writing the post… (about a minute)" : "Make a post with this"}</button>
              {open.kind === "image" && <button className="btn" type="button" onClick={() => animate(open)} disabled={busy !== null}>{busy === "animate" ? "Starting…" : "Turn into a video"}</button>}
              <a className="btn btn-ghost" href={open.url!} download target="_blank" rel="noreferrer">Download</a>
              {!open.usedBy && <button className="btn btn-ghost btn-danger" type="button" onClick={() => remove(open)} disabled={busy !== null}>{busy === "delete" ? "Deleting…" : "Delete"}</button>}
              <button className="btn btn-ghost" type="button" onClick={() => setOpen(null)} disabled={busy === "post"} style={{ marginLeft: "auto" }}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
