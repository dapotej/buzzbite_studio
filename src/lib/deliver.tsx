"use client";
import { uploadFile } from "@/lib/uploadFile";
import { createRoot } from "react-dom/client";
import { PostCanvas, POST_W } from "@/templates/PostCanvas";
import { ensureFonts, exportMp4, exportPng, slidesPdf } from "./export";
import { exportReel, reelCover } from "./reel";
import { explainerCover, exportExplainer } from "./explainer";
import { designKey, isVideoPost, type Brand, type Post, type PublishFile } from "./types";

const plain = (s: string) => s.replace(/\*/g, "").trim();
/** The next paint, or a short wait when the tab is in the background (browsers pause frames there). */
const nextFrame = () => new Promise<void>((r) => {
  const t = setTimeout(r, 60);
  requestAnimationFrame(() => { clearTimeout(t); r(); });
});
/** Moves every animation in the design to its end, so a still shows the finished post. */
function settled(node: HTMLElement): HTMLElement {
  for (const a of node.getAnimations({ subtree: true })) {
    const t = a.effect?.getComputedTiming();
    const end = Number(t?.endTime);
    a.pause();
    a.currentTime = Number.isFinite(end) ? Math.max(0, end - 1) : Number(t?.delay ?? 0) + Number(t?.duration ?? 0) || 0;
  }
  return node;
}

/**
 * Makes the final files for a post (a JPEG, carousel slides plus a LinkedIn PDF, or an MP4),
 * uploads them, and saves them on the post so it can be scheduled. Rendered off-screen at
 * full size with full-resolution photos.
 */
export async function makePostFiles(brand: Brand, post: Post, onProgress: (fraction: number) => void = () => {}): Promise<void> {
  const key = designKey(post.spec, brand.updated_at);
  ensureFonts([brand.profile.fonts.display, brand.profile.fonts.body]);
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, { position: "fixed", left: "-20000px", top: "0", width: `${POST_W}px`, pointerEvents: "none" });
  document.body.appendChild(host);
  const root = createRoot(host);

  async function draw(slide: number): Promise<HTMLElement> {
    root.render(<PostCanvas brand={brand.profile} spec={post.spec} logoOnLight={brand.logo_on_light} logoOnDark={brand.logo_on_dark} slide={slide} />);
    await nextFrame();
    await nextFrame();
    const node = host.firstElementChild as HTMLElement | null;
    if (!node) throw new Error("Could not draw the post.");
    await Promise.all(Array.from(node.querySelectorAll("img")).map((img) => img.decode().catch(() => undefined)));
    return node;
  }

  const dir = `brands/${brand.id}/posts/${post.id}`;
  const put = async (blob: Blob, name: string) =>
    (await uploadFile(`${dir}/${name}`, blob, { contentType: blob.type })).url;
  /** A video's cover still, uploaded. A cover that fails never stops the post: the platform picks a frame instead. */
  const coverOf = async (make: () => Promise<Blob>): Promise<{ cover?: string }> => {
    try { return { cover: await put(await make(), "cover.jpg") }; }
    catch (e) { console.warn("cover image failed", e); return {}; }
  };

  try {
    let files: Record<"instagram" | "linkedin", PublishFile[]> & { tiktok?: PublishFile[] };
    if (post.spec.template === "reel") {
      // Vertical 9:16 with voice-over and music: Instagram posts it as a Reel.
      const { blob, audio } = await exportReel({ spec: post.spec, brand: brand.profile, logo: brand.logo_on_dark ?? brand.logo_on_light }, (f) => onProgress(f * 0.85));
      if (audio !== "aac") throw new Error("This browser can't record reel sound in the format Instagram needs. Approve this reel from Chrome or Safari.");
      const url = await put(blob, "reel.mp4");
      const cover = await coverOf(() => reelCover({ spec: post.spec, brand: brand.profile, logo: brand.logo_on_dark ?? brand.logo_on_light }));
      files = { instagram: [{ url, type: "video", ...cover }], linkedin: [{ url, type: "video", ...cover }] };
    } else if (post.spec.template === "explainer") {
      const { blob, audio } = await exportExplainer({ spec: post.spec, brand: brand.profile, logo: brand.logo_on_light ?? brand.logo_on_dark }, (f) => onProgress(f * 0.85));
      if (audio !== "aac") throw new Error("This browser can't record the voice-over in the format Instagram needs. Approve this explainer from Chrome or Safari.");
      const url = await put(blob, "explainer.mp4");
      const cover = await coverOf(() => explainerCover({ spec: post.spec, brand: brand.profile, logo: brand.logo_on_light ?? brand.logo_on_dark }));
      files = { instagram: [{ url, type: "video", ...cover }], linkedin: [{ url, type: "video", ...cover }] };
    } else if (isVideoPost(post.spec)) {
      const { blob } = await exportMp4(await draw(0), (f) => onProgress(f * 0.85));
      const url = await put(blob, "post.mp4");
      // The finished design (animations start empty, so the first frame would be a blank cover).
      const cover = await coverOf(async () => exportPng(settled(await draw(0)), "jpeg"));
      files = { instagram: [{ url, type: "video", ...cover }], linkedin: [{ url, type: "video", ...cover }] };
    } else if (post.spec.template === "carousel" && post.spec.slides.length > 1) {
      const count = Math.min(10, post.spec.slides.length); // Instagram allows 10 slides
      const jpegs: Blob[] = [];
      for (let i = 0; i < count; i++) {
        jpegs.push(await exportPng(await draw(i), "jpeg"));
        onProgress(((i + 1) / count) * 0.6);
      }
      const urls: string[] = [];
      for (let i = 0; i < jpegs.length; i++) {
        urls.push(await put(jpegs[i], `slide-${String(i + 1).padStart(2, "0")}.jpg`));
        onProgress(0.6 + ((i + 1) / jpegs.length) * 0.25);
      }
      const pdf = await put(await slidesPdf(jpegs), "carousel.pdf");
      const title = plain(post.spec.slides[0]?.headline || post.spec.headline || post.title).slice(0, 200);
      files = { instagram: urls.map((url) => ({ url, type: "image" })), linkedin: [{ url: pdf, type: "document", title }] };
    } else {
      const url = await put(await exportPng(await draw(0), "jpeg"), "post.jpg");
      onProgress(0.85);
      files = { instagram: [{ url, type: "image" }], linkedin: [{ url, type: "image" }] };
    }
    // TikTok takes the same video, or the same images as a photo post.
    files.tiktok = files.instagram;
    const res = await fetch(`/api/posts/${post.id}/files`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, files }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not save the post's files.");
    onProgress(1);
  } finally {
    root.unmount();
    host.remove();
  }
}

/** True when a post's saved files still match its design. */
export function filesReady(brand: Brand, post: Post): boolean {
  return Boolean(post.publishing.files) && post.publishing.filesKey === designKey(post.spec, brand.updated_at);
}
