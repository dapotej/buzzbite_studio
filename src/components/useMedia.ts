"use client";
import { upload } from "@vercel/blob/client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LibraryItem, Media } from "@/lib/types";

const asItem = (m: Media | LibraryItem): LibraryItem => ({ usedBy: null, older: false, ...m });

/**
 * Takes a still from a video file in the browser (about a second in) as a JPEG, for its cover.
 * Gives up after 10 seconds, or at once when the browser can't decode the video (e.g. HEVC .mov in Chrome).
 */
function videoStill(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  const work = new Promise<Blob | null>((resolve) => {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onerror = () => resolve(null);
    video.onloadeddata = () => { video.currentTime = Math.min(1, (video.duration || 2) / 4); };
    video.onseeked = () => {
      try {
        const scale = Math.min(1, 1440 / Math.max(video.videoWidth, video.videoHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        if (!canvas.width || !canvas.height) return resolve(null);
        canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((b) => resolve(b), "image/jpeg", 0.88);
      } catch {
        resolve(null);
      }
    };
    video.src = url;
  });
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000));
  return Promise.race([work, timeout]).finally(() => { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); });
}

const VIDEO_EXT = /\.(mp4|m4v|mov|qt|webm)$/i;
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
/** Some systems (Windows with .mov files) give no file type, so fall back to the extension. */
const kindOf = (f: File): "image" | "video" | null =>
  f.type.startsWith("video/") || (!f.type && VIDEO_EXT.test(f.name)) ? "video" : f.type.startsWith("image/") || (!f.type && IMAGE_EXT.test(f.name)) ? "image" : null;
const contentTypeOf = (f: File) => f.type || (/\.(mov|qt)$/i.test(f.name) ? "video/quicktime" : /\.webm$/i.test(f.name) ? "video/webm" : /\.(mp4|m4v)$/i.test(f.name) ? "video/mp4" : /\.png$/i.test(f.name) ? "image/png" : /\.webp$/i.test(f.name) ? "image/webp" : "image/jpeg");

/** The brand's media library, with uploads, AI generation and polling of pending jobs. */
export function useMedia(brandId: string, initial: LibraryItem[] = []) {
  const [items, setItems] = useState<LibraryItem[]>(initial);
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(async () => {
    const res = await fetch(`/api/brands/${brandId}/media`);
    if (res.ok) setItems(await res.json());
  }, [brandId]);

  // Poll pending generations every 6 seconds until they finish.
  useEffect(() => {
    const pending = items.filter((m) => m.status === "pending");
    if (!pending.length) return;
    timer.current = setTimeout(async () => {
      const updated: Media[] = await Promise.all(pending.map((m) => fetch(`/api/media/${m.id}`).then((r) => (r.ok ? r.json() : m)).catch(() => m)));
      setItems((cur) =>
        cur
          .map((m) => { const u = updated.find((x) => x.id === m.id); return u ? { ...m, ...u } : m; })
          .filter((m) => {
            if (m.status === "failed") setError(m.error ?? "A generation failed.");
            return m.status !== "failed";
          }),
      );
    }, 6000);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [items]);

  async function uploadFiles(files: FileList | File[], onProgress?: (name: string, pct: number) => void) {
    setError("");
    for (const file of Array.from(files)) {
      const kind = kindOf(file);
      if (!kind) { setError(`${file.name} is not a photo or video (use JPG, PNG, WebP, MP4, MOV or WebM).`); continue; }
      try {
        const safe = file.name.replace(/[^\w.-]+/g, "-");
        const blob = await upload(`brands/${brandId}/${safe}`, file, {
          access: "public",
          handleUploadUrl: "/api/media/upload",
          contentType: contentTypeOf(file),
          multipart: file.size > 50 * 1024 * 1024,
          onUploadProgress: (p) => onProgress?.(file.name, p.percentage),
        });
        // Save it straight away, so it shows up even if the cover still below can't be made.
        const res = await fetch(`/api/brands/${brandId}/media`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: blob.url, kind, description: file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ") }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not save the upload.");
        const m: LibraryItem = asItem(await res.json());
        setItems((cur) => [m, ...cur]);
        if (kind === "video") {
          onProgress?.(`${file.name}: making a cover`, 100);
          const still = await videoStill(file);
          if (still) {
            const cover = await upload(`brands/${brandId}/${safe.replace(/\.[^.]+$/, "")}-cover.jpg`, still, { access: "public", handleUploadUrl: "/api/media/upload", contentType: "image/jpeg" });
            const r = await fetch(`/api/media/${m.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ poster_url: cover.url }) });
            if (r.ok) setItems((cur) => cur.map((x) => (x.id === m.id ? { ...x, poster_url: cover.url } : x)));
          }
        }
      } catch (e) {
        setError(`${file.name}: ${e instanceof Error ? e.message : "upload failed"}`);
      }
    }
    // Claude describes each upload a few seconds later; pick up the descriptions.
    setTimeout(() => void reload(), 8000);
  }

  async function generate(body: { kind: "image" | "video"; brief: string; sourceId?: string }): Promise<Media | null> {
    setError("");
    const res = await fetch(`/api/brands/${brandId}/media/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error ?? "Could not start the generation."); return null; }
    setItems((cur) => [asItem(data), ...cur]);
    return data;
  }

  async function remove(id: string): Promise<boolean> {
    setError("");
    const res = await fetch(`/api/media/${id}`, { method: "DELETE" });
    if (!res.ok) { setError((await res.json().catch(() => ({}))).error ?? "Could not delete it."); return false; }
    setItems((cur) => cur.filter((m) => m.id !== id));
    return true;
  }

  async function removeOlder(ids: string[]): Promise<void> {
    setError("");
    const res = await fetch(`/api/brands/${brandId}/media`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) });
    if (!res.ok) { setError("Could not delete the older versions."); return; }
    await reload();
  }

  return { items, error, setError, reload, uploadFiles, generate, remove, removeOlder };
}
