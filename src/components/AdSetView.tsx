"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { upload } from "@vercel/blob/client";
import { ScaledAd } from "./AdPreview";
import { MetaLaunch } from "./MetaLaunch";
import { MediaPicker } from "./MediaPicker";
import { AdCanvas } from "@/templates/AdCanvas";
import { downloadBlob, ensureFonts, exportMp4, exportNode, zipFiles } from "@/lib/export";
import { AD_CTAS, AD_GOALS, AD_SIZES, type AdSet, type AdSize, type AdSpec, type AdVariant, type Brand, type LibraryItem } from "@/lib/types";

const ANGLES: Record<AdVariant["angle"], string> = {
  benefit: "Benefit", pain: "Problem it solves", proof: "Proof", offer: "Offer", objection: "Answers a doubt", how: "How it works",
};
const SIZES = Object.keys(AD_SIZES) as AdSize[];
const AD_SECONDS = 8;

/** What a good-performing ad gets right, checked for this one. */
function checks(v: AdVariant, hasLogo: boolean, photoReady: boolean, motion: boolean): { ok: boolean; text: string }[] {
  const words = v.hook.replace(/\*/g, "").trim().split(/\s+/).filter(Boolean).length;
  const firstSentence = v.meta.primaryText.split(/(?<=[.?!])\s/)[0] ?? "";
  return [
    { ok: words <= 7, text: words <= 7 ? `Headline is ${words} words: readable at a glance` : `Headline is ${words} words: aim for 7 or fewer` },
    { ok: firstSentence.length <= 125, text: firstSentence.length <= 125 ? "The hook shows before “See more”" : "The first sentence is cut off on phones: shorten it" },
    { ok: true, text: `One clear button: ${v.cta}` },
    { ok: hasLogo, text: hasLogo ? "Your logo is on every size" : "Add your logo in the Brand kit so people know it's you" },
    { ok: true, text: "Story size keeps text clear of the app's buttons" },
    ...(motion ? [{ ok: true, text: "Message on screen within 2 seconds, and it works with the sound off" }] : []),
    { ok: v.linkedin.introText.length <= 150, text: v.linkedin.introText.length <= 150 ? "LinkedIn text fits without being cut" : "LinkedIn text is over 150 characters" },
    ...(v.proof ? [{ ok: false, text: `Check this is true before you run it: “${v.proof}”` }] : []),
    ...(photoReady ? [] : [{ ok: false, text: "The photo is still being made" }]),
  ];
}

function copyText(ad: AdSet, v: AdVariant, i: number): string {
  return [
    `Ad ${i + 1}: ${ANGLES[v.angle]}`, "",
    "FACEBOOK AND INSTAGRAM", `Primary text: ${v.meta.primaryText}`, `Headline: ${v.meta.headline}`, `Description: ${v.meta.description}`, `Button: ${v.cta}`, `Link: ${ad.link}`, "",
    "LINKEDIN", `Introductory text: ${v.linkedin.introText}`, `Headline: ${v.linkedin.headline}`, `Button: ${v.cta}`, `Link: ${ad.link}`, "",
    "SIZES", ...SIZES.map((s) => `${AD_SIZES[s].label} (${AD_SIZES[s].w}x${AD_SIZES[s].h}): ${AD_SIZES[s].use}`),
  ].join("\n");
}

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "ad";

function CopyField({ label, text, limit }: { label: string; text: string; limit?: number }) {
  const [done, setDone] = useState(false);
  return (
    <div className="promo-copy">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="small muted">{label}{limit ? ` · ${text.length}/${limit}` : ""}</span>
        <button type="button" className="linkbtn" onClick={async () => { await navigator.clipboard.writeText(text).catch(() => undefined); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? "Copied" : "Copy"}</button>
      </div>
      <p>{text || <span className="muted">(none)</span>}</p>
    </div>
  );
}

export function AdSetView({ brand, initial, photos, owner, country }: { brand: Brand; initial: AdSet; photos: LibraryItem[]; owner: boolean; country: string | null }) {
  const router = useRouter();
  const [ad, setAd] = useState(initial);
  const [size, setSize] = useState<AdSize>("portrait");
  const [motion, setMotion] = useState(false);
  const [replay, setReplay] = useState(0);
  // "Download all" draws one ad at a time off screen (keeping 12 full-size ads on the page made some
  // browsers, Safari especially, stop painting the visible ones).
  const [stage, setStage] = useState<{ v: AdVariant; size: AdSize; motion: boolean; n: number } | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<AdVariant | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [picking, setPicking] = useState(false);
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  const stageRef = useRef<HTMLDivElement>(null);

  /** Draws one ad off screen and waits until its photo (or clip) has loaded. */
  async function staged(v: AdVariant, size: AdSize, motion: boolean): Promise<HTMLElement | null> {
    setStage((cur) => ({ v, size, motion, n: (cur?.n ?? 0) + 1 }));
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 80)));
    const root = stageRef.current?.firstElementChild as HTMLElement | null;
    if (!root) return null;
    await Promise.all(Array.from(root.querySelectorAll("img")).map((img) => (img.complete ? null : new Promise((ok) => { img.onload = ok; img.onerror = ok; }))));
    return root;
  }
  const hasLogo = !!(brand.logo_on_light || brand.logo_on_dark);
  const photoReady = !!ad.image_url;
  useEffect(() => { ensureFonts([brand.profile.fonts.display, brand.profile.fonts.body]); }, [brand.profile.fonts.display, brand.profile.fonts.body]);

  // While the photo is being made, check on it every 5 seconds.
  useEffect(() => {
    if (ad.image_url || !ad.media_id || ad.photo_status === "failed") return;
    const t = setTimeout(async () => {
      await fetch(`/api/media/${ad.media_id}`).catch(() => undefined);
      const res = await fetch(`/api/creative/${ad.id}`);
      if (res.ok) setAd(await res.json());
    }, 5000);
    return () => clearTimeout(t);
  }, [ad]);

  async function save(spec: AdSpec) {
    setBusy("save");
    const res = await fetch(`/api/creative/${ad.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec }) });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setMessage(data.error ?? "Could not save.");
    setAd(data); setEditing(null); setDraft(null); setMessage("Saved.");
  }

  async function newPhoto(mediaId?: string) {
    setBusy("photo"); setMessage("");
    const res = await fetch(`/api/creative/${ad.id}/photo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(mediaId ? { mediaId } : {}) });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setMessage(data.error ?? "Could not change the photo.");
    setAd(data);
  }

  const node = (el: HTMLElement | null | undefined) => (el?.firstElementChild as HTMLElement | null) ?? null;

  async function downloadOne(i: number) {
    const el = node(refs.current[i]);
    if (!el) return;
    setBusy(`one-${i}`); setMessage("");
    try {
      const { w, h } = AD_SIZES[size];
      if (motion) {
        const { blob } = await exportMp4(el, (f) => setMessage(`Making the video… ${Math.round(f * 100)}%`), { width: w, height: h, seconds: AD_SECONDS });
        downloadBlob(blob, `${slug(ad.spec.title)}-ad${i + 1}-${size}.mp4`);
        setMessage("");
      } else {
        downloadBlob(await exportNode(el, w, h, "jpeg"), `${slug(ad.spec.title)}-ad${i + 1}-${size}.jpg`);
      }
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not make the file."); }
    setBusy(null);
  }

  async function downloadAll(withVideo: boolean) {
    setBusy(withVideo ? "all-video" : "all"); setMessage("");
    try {
      const files: Record<string, Blob | string> = {};
      const total = ad.spec.variants.length * SIZES.length;
      let made = 0;
      for (const [i, v] of ad.spec.variants.entries()) {
        for (const s of SIZES) {
          const { w, h } = AD_SIZES[s];
          const name = `ad${i + 1}-${slug(ANGLES[v.angle])}/${s}-${w}x${h}`;
          setMessage(`Making image ${made + 1} of ${total}…`);
          const still = await staged(v, s, false);
          if (still) files[`${name}.jpg`] = await exportNode(still, w, h, "jpeg");
          if (withVideo) {
            const moving = await staged(v, s, true);
            if (moving) {
              const { blob } = await exportMp4(moving, (f) => setMessage(`Making video ${made + 1} of ${total}… ${Math.round(f * 100)}%`), { width: w, height: h, seconds: AD_SECONDS });
              files[`${name}.mp4`] = blob;
            }
          }
          made++;
        }
        files[`ad${i + 1}-${slug(ANGLES[v.angle])}/ad-text.txt`] = copyText(ad, v, i);
      }
      files["HOW-TO-RUN.txt"] = HOW_TO_RUN;
      downloadBlob(await zipFiles(files), `${slug(ad.spec.title)}-ads${withVideo ? "-with-video" : ""}.zip`);
      setMessage("");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not make the files."); }
    setStage(null);
    setBusy(null);
  }

  /** Each ad as a 4:5 feed image and a 9:16 Stories image, uploaded so Meta can fetch them. */
  async function exportForMeta(onStep: (text: string) => void): Promise<{ feed: string; story: string }[]> {
    const out: { feed: string; story: string }[] = [];
    try {
      for (const [i, v] of ad.spec.variants.entries()) {
        const urls: Record<"feed" | "story", string> = { feed: "", story: "" };
        for (const [key, s] of [["feed", "portrait"], ["story", "story"]] as const) {
          onStep(`Preparing ad ${i + 1} of ${ad.spec.variants.length}…`);
          const el = await staged(v, s, false);
          if (!el) throw new Error("Could not draw the ad.");
          const jpg = await exportNode(el, AD_SIZES[s].w, AD_SIZES[s].h, "jpeg");
          const up = await upload(`brands/${brand.id}/creative/${ad.id}-ad${i + 1}-${s}.jpg`, jpg, { access: "public", handleUploadUrl: "/api/media/upload", contentType: "image/jpeg" });
          urls[key] = up.url;
        }
        out.push(urls);
      }
    } finally {
      setStage(null);
    }
    return out;
  }

  async function remove() {
    if (!confirm("Delete this ad set?")) return;
    await fetch(`/api/creative/${ad.id}`, { method: "DELETE" });
    router.push(`/b/${brand.id}/promote`);
  }

  return (
    <div className="wrap">
      <p className="small"><Link href={`/b/${brand.id}/promote`}>← All ads</Link></p>
      <div className="head">
        <div>
          <h1 className="title">{ad.spec.title}</h1>
          <p className="sub">{AD_GOALS[ad.goal]} · {ad.spec.audience}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-ink" type="button" onClick={() => downloadAll(false)} disabled={busy !== null || !photoReady}>{busy === "all" ? "Making files…" : "Download images (ZIP)"}</button>
          <button className="btn" type="button" onClick={() => downloadAll(true)} disabled={busy !== null || !photoReady} title="Images and animated MP4s in every size. Takes a few minutes.">{busy === "all-video" ? "Making videos…" : "Images + videos (ZIP)"}</button>
          <button className="btn btn-ghost btn-danger" type="button" onClick={remove}>Delete</button>
        </div>
      </div>

      <details className="card promo-tips">
        <summary><strong>How to get the best results from these ads</strong></summary>
        <pre>{HOW_TO_RUN}</pre>
      </details>

      <MediaPicker items={photos} open={picking} onClose={() => setPicking(false)} onPick={(m) => { setPicking(false); if (m) void newPhoto(m.id); }} title="Use another photo or video" />
      {ad.video_url && <p className="small muted" style={{ margin: "0 0 12px" }}>These ads use your video: the animated versions play it behind the text.</p>}
      <MetaLaunch brandId={brand.id} ad={ad} owner={owner} country={country} ready={photoReady} exportImages={exportForMeta} onLaunched={(launch) => setAd({ ...ad, launch })} />

      <div className="row promo-bar">
        <div className="seg" role="group" aria-label="Still or animated">
          <button type="button" aria-pressed={!motion} onClick={() => setMotion(false)}>Still</button>
          <button type="button" aria-pressed={motion} onClick={() => { setMotion(true); setReplay((n) => n + 1); }}>Animated</button>
        </div>
        <div className="seg" role="group" aria-label="Size">
          {SIZES.map((s) => <button key={s} type="button" aria-pressed={size === s} onClick={() => { setSize(s); setReplay((n) => n + 1); }} title={AD_SIZES[s].label}>{AD_SIZES[s].label.split(" ")[0]}</button>)}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn" type="button" onClick={() => setPicking(true)} disabled={busy !== null}>{busy === "photo" ? "Changing…" : "Change photo or video"}</button>
          <button className="btn btn-ghost" type="button" onClick={() => newPhoto()} disabled={busy !== null}>{busy === "photo" ? "Starting…" : "New AI photo"}</button>
        </div>
      </div>
      <p className="small muted" style={{ margin: "0 0 12px" }}>{AD_SIZES[size].label} · {AD_SIZES[size].w}×{AD_SIZES[size].h} · {AD_SIZES[size].use}.{motion ? ` Animated: an ${AD_SECONDS}-second MP4${ad.video_url ? " with your clip behind the text" : ""}. ` : " "}{motion && <button type="button" className="linkbtn" onClick={() => setReplay((n) => n + 1)}>Replay</button>}</p>
      {!photoReady && !!ad.media_id && ad.photo_status !== "failed" && (
        <div className="promo-status" role="status">
          <span className="spinner" aria-hidden="true" />
          <div><strong>Your 3 ads are written. Now making their photo…</strong><span>This usually takes 20–40 seconds and the ads update here by themselves. You can leave this page; it carries on without you.</span></div>
        </div>
      )}
      {!photoReady && (ad.photo_status === "failed" || !ad.media_id) && (
        <div className="promo-status promo-status-bad" role="alert">
          <div>
            <strong>The ads are written, but their photo couldn&rsquo;t be made.</strong>
            <span>{ad.issue ?? "The photo didn't start."} Choose one of your own photos with &ldquo;Use another photo&rdquo; above (that works straight away), or try &ldquo;New AI photo&rdquo; again later.</span>
          </div>
        </div>
      )}
      {photoReady && !message && busy === null && <p className="small promo-ready">✓ Ready: 3 ads in 4 sizes. Download them, or switch to Animated to see the video versions.</p>}
      {message && <p className="small" role="status">{message}</p>}

      <div className="promo-grid">
        {ad.spec.variants.map((v, i) => {
          const shown = editing === i && draft ? draft : v;
          return (
            <section key={i} className="card stack promo-var">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>Ad {i + 1} · {ANGLES[v.angle]}</strong>
                <span className="chip">{v.cta}</span>
              </div>
              <ScaledAd brand={brand.profile} variant={shown} size={size} photo={ad.image_url} focus={ad.photo_focus} logoOnLight={brand.logo_on_light} logoOnDark={brand.logo_on_dark} canvasRef={(el) => { refs.current[i] = el; }} motion={motion} video={ad.video_url} replayKey={`${size}-${motion}-${replay}`} />
              <p className="small muted" style={{ margin: 0 }}>{v.why}</p>
              <ul className="promo-checks">
                {checks(shown, hasLogo, photoReady, motion).map((c) => <li key={c.text} className={c.ok ? "ok" : "warn"}>{c.text}</li>)}
              </ul>

              {editing === i && draft ? (
                <div className="stack promo-edit">
                  <label>Headline on the ad<input type="text" value={draft.hook} maxLength={70} onChange={(e) => setDraft({ ...draft, hook: e.target.value })} /></label>
                  <label>Line under it<input type="text" value={draft.support} maxLength={90} onChange={(e) => setDraft({ ...draft, support: e.target.value })} /></label>
                  <label>Offer badge<input type="text" value={draft.badge} maxLength={40} onChange={(e) => setDraft({ ...draft, badge: e.target.value })} /></label>
                  <label>Button<select value={draft.cta} onChange={(e) => setDraft({ ...draft, cta: e.target.value as AdVariant["cta"] })}>{AD_CTAS.map((c) => <option key={c}>{c}</option>)}</select></label>
                  <label>Facebook and Instagram text<textarea rows={4} value={draft.meta.primaryText} onChange={(e) => setDraft({ ...draft, meta: { ...draft.meta, primaryText: e.target.value } })} /></label>
                  <label>Facebook and Instagram headline<input type="text" value={draft.meta.headline} maxLength={40} onChange={(e) => setDraft({ ...draft, meta: { ...draft.meta, headline: e.target.value } })} /></label>
                  <label>LinkedIn text<textarea rows={3} value={draft.linkedin.introText} maxLength={150} onChange={(e) => setDraft({ ...draft, linkedin: { ...draft.linkedin, introText: e.target.value } })} /></label>
                  <label>LinkedIn headline<input type="text" value={draft.linkedin.headline} maxLength={70} onChange={(e) => setDraft({ ...draft, linkedin: { ...draft.linkedin, headline: e.target.value } })} /></label>
                  <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
                    <button className="btn btn-ghost" type="button" onClick={() => { setEditing(null); setDraft(null); }}>Cancel</button>
                    <button className="btn btn-ink" type="button" disabled={busy !== null} onClick={() => save({ ...ad.spec, variants: ad.spec.variants.map((x, j) => (j === i ? draft : x)) })}>{busy === "save" ? "Saving…" : "Save"}</button>
                  </div>
                </div>
              ) : (
                <>
                  <h3 className="promo-h">Facebook and Instagram</h3>
                  <CopyField label="Primary text" text={v.meta.primaryText} />
                  <CopyField label="Headline" text={v.meta.headline} limit={40} />
                  {v.meta.description && <CopyField label="Description" text={v.meta.description} limit={30} />}
                  <h3 className="promo-h">LinkedIn</h3>
                  <CopyField label="Introductory text" text={v.linkedin.introText} limit={150} />
                  <CopyField label="Headline" text={v.linkedin.headline} limit={70} />
                  <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <button className="btn" type="button" onClick={() => downloadOne(i)} disabled={busy !== null || !photoReady}>{busy === `one-${i}` ? "Making…" : `Download ${AD_SIZES[size].label.split(" ")[0].toLowerCase()} ${motion ? "video" : "image"}`}</button>
                    <button className="btn btn-ghost" type="button" onClick={() => { setEditing(i); setDraft(v); }} disabled={busy !== null}>Edit text</button>
                  </div>
                </>
              )}
            </section>
          );
        })}
      </div>

      {/* One ad at a time, off screen, while "Download all" runs. */}
      <div ref={stageRef} aria-hidden="true" style={{ position: "fixed", left: -30000, top: 0, pointerEvents: "none" }}>
        {stage && <AdCanvas key={stage.n} brand={brand.profile} variant={stage.v} size={stage.size} photo={ad.image_url} focus={ad.photo_focus} logoOnLight={brand.logo_on_light} logoOnDark={brand.logo_on_dark} motion={stage.motion} video={stage.motion ? ad.video_url : null} />}
      </div>
    </div>
  );
}

const HOW_TO_RUN = `1. Test all three ads at once. Put them in one ad set with the same budget, so the platform shows each to similar people.
2. Leave them alone for 5-7 days. Changing an ad restarts the platform's learning; judge on cost per result, not clicks.
3. Keep the winner, switch off the others, and make a new set to beat it.
4. Stories and Reels: use the animated MP4s (movement stops the scroll). Feeds: run the image and the video side by side and let the platform pick.
5. Use the right size for each placement: Portrait 4:5 for Facebook and Instagram feeds, Story 9:16 for Stories and Reels, Square for anywhere, Landscape for LinkedIn and link ads.
6. Match the button and the page: the link should open on what the ad promised (the offer, the product, the booking form).
7. Check every claim, number and offer is true before you run it.`;
