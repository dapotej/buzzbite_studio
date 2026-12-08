"use client";
import { uploadFile } from "@/lib/uploadFile";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ColourPicker, LogoUpload, SocialAccounts } from "./BrandKit";
import type { Brand, SocialAccount } from "@/lib/types";

const STEPS = 6;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * New brand setup: the business (website and/or brand guidelines), what Buzzbite learned, the look,
 * connected accounts, when to post, and the first two weeks of posts. Resumable at any step
 * (/setup?brand=…&step=…), since connecting an account leaves the page.
 */
export function SetupWizard({ workspaceId, initialBrand, initialStep }: { workspaceId: string; initialBrand: Brand | null; initialStep: number }) {
  const router = useRouter();
  const [step, setStep] = useState(initialBrand ? Math.min(Math.max(initialStep, 2), STEPS) : 1);
  const [brand, setBrand] = useState<Brand | null>(initialBrand);
  const [colors, setColors] = useState<Brand["profile"]["colors"] | null>(initialBrand?.profile.colors ?? null);
  const [logos, setLogos] = useState<{ light: string | null; dark: string | null }>({ light: initialBrand?.logo_on_light ?? null, dark: initialBrand?.logo_on_dark ?? null });
  const [files, setFiles] = useState<{ name: string; url: string }[]>([]);
  const [accounts, setAccounts] = useState<SocialAccount[]>(initialBrand?.social.accounts ?? []);
  const [days, setDays] = useState<number[]>(initialBrand?.settings.days ?? [0, 2, 4]);
  const [time, setTime] = useState(initialBrand?.settings.time ?? "10:00");
  const [timeMode, setTimeMode] = useState<"best" | "fixed">(initialBrand?.settings.timeMode ?? "best");
  const [tz] = useState(() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos"; } catch { return "Africa/Lagos"; } });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [readNote, setReadNote] = useState<{ ok: boolean; text: string } | null>(null);
  // Admin onboarding funnel: note each screen reached (first time only, server side).
  useEffect(() => {
    const name = ["setup", "learned", "look", "connect", "days", "first-posts"][step - 1];
    if (name) fetch("/api/onboarding", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ step: name }), keepalive: true }).catch(() => undefined);
  }, [step]);
  const go = (n: number) => { setError(""); setStep(n); if (brand) window.history.replaceState(null, "", `/setup?brand=${brand.id}&step=${n}`); };

  async function addFiles(list: FileList | null) {
    if (!list?.length) return;
    setBusy("files"); setError("");
    try {
      const added: { name: string; url: string }[] = [];
      for (const f of Array.from(list).slice(0, 6 - files.length)) {
        if (f.size > 25 * 1024 * 1024) throw new Error(`${f.name} is over 25 MB.`);
        const safe = f.name.replace(/[^\w.-]+/g, "-");
        const up = await uploadFile(`setup/${workspaceId}/${safe}`, f, { contentType: f.type || undefined });
        added.push({ name: f.name, url: up.url });
      }
      setFiles([...files, ...added]);
    } catch (e) { setError(e instanceof Error ? e.message : "Upload failed."); }
    setBusy(null);
  }

  async function read(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    let website = String(f.get("website") ?? "").trim();
    const described = String(f.get("source") ?? "").trim().length >= 40;
    // People without a site often type their email or an Instagram handle here.
    if (/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(website)) {
      if (!files.length && !described) return setError("That’s an email address. Add your website (like yourbusiness.com), or if you don’t have one, describe the business in a few sentences under “Anything else?”.");
      website = "";
    }
    if (!website && !files.length && !described) {
      return setError("Add your website, upload your brand guidelines, or describe the business in a few sentences under “Anything else?”.");
    }
    setBusy("read"); setError("");
    try {
      const res = await fetch("/api/brands", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: f.get("name"), website, source: f.get("source"), files: files.map((x) => x.url) }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not set up the brand.");
      const b: Brand = await (await fetch(`/api/brands/${data.id}`)).json();
      setBrand(b); setColors(b.profile.colors); setLogos({ light: b.logo_on_light, dark: b.logo_on_dark });
      const parts: string[] = [];
      if (data.site) parts.push(`Read ${data.site.pages} page${data.site.pages === 1 ? "" : "s"} of ${new URL(data.site.url).hostname}${data.site.logo ? ", with your logo" : ""}${data.site.fonts?.length ? ` and fonts (${data.site.fonts.slice(0, 2).join(", ")})` : ""}.`);
      if (files.length) parts.push(`Read your ${files.length === 1 ? "file" : `${files.length} files`}.`);
      if (parts.length) setReadNote({ ok: true, text: parts.join(" ") });
      else if (data.siteNote) setReadNote({ ok: false, text: `${data.siteNote} We used what you wrote instead.` });
      setStep(2);
      window.history.replaceState(null, "", `/setup?brand=${data.id}&step=2`);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    setBusy(null);
  }

  async function saveLook() {
    if (!brand || !colors) return;
    setBusy("look"); setError("");
    const res = await fetch(`/api/brands/${brand.id}`, { method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile: { ...brand.profile, colors }, logo_on_light: logos.light, logo_on_dark: logos.dark }) });
    setBusy(null);
    if (!res.ok) return setError("Could not save. Try again.");
    go(4);
  }

  async function saveSchedule() {
    if (!brand) return;
    setBusy("schedule"); setError("");
    const res = await fetch(`/api/brands/${brand.id}`, { method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ settings: { ...brand.settings, days: [...days].sort(), time, timeMode, tz } }) });
    setBusy(null);
    if (!res.ok) return setError("Could not save. Try again.");
    go(6);
  }

  async function planFirstPosts() {
    if (!brand) return;
    setBusy("plan"); setError("");
    try {
      const from = new Date(Date.now() + 86400_000), to = new Date(Date.now() + 14 * 86400_000);
      for (let i = 0; i < 2; i++) {
        const res = await fetch(`/api/brands/${brand.id}/fill`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: iso(from), to: iso(to) }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? "Could not plan the posts.");
        if (!data.remaining) break;
      }
      router.push(`/b/${brand.id}?welcome=1`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(null); }
  }

  const bar = <div className="wiz-steps" aria-label={`Step ${step} of ${STEPS}`}>{Array.from({ length: STEPS }, (_, i) => <span key={i} className={i < step ? "on" : ""} />)}</div>;
  const head = (n: number, title: string, sub: React.ReactNode) => (
    <div><div className="small muted">Step {n} of {STEPS}</div><h1 className="title" style={{ marginTop: 8 }}>{title}</h1><p className="sub">{sub}</p></div>
  );
  const p = brand?.profile;

  if (step === 1) return (
    <form className="card stack" style={{ gap: 18, padding: 26 }} onSubmit={read}>
      {bar}
      {head(1, "Tell us about the business", "Add your website, your brand guidelines, or both. Buzzbite reads them for your voice, what you sell, your colours, fonts and logo.")}
      <label className="field">Business name<input type="text" name="name" required maxLength={80} placeholder="e.g. Beamer" /></label>
      <label className="field">Website<span className="hint">We read your home page and a few key pages, like About and Services.</span><input type="text" name="website" inputMode="url" placeholder="yourbusiness.com" /></label>
      <div className="field">
        Brand guidelines or materials
        <span className="hint">No website, or want to be precise? Upload your brand guidelines, a brand book, a pitch deck or a menu: PDFs or images, up to 6 files, 25 MB each.</span>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 6 }}>
          {files.map((f) => (
            <span key={f.url} className="chip">{f.name} <button type="button" className="linkbtn" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x.url !== f.url))}>×</button></span>
          ))}
          {files.length < 6 && (
            <label className="btn">{busy === "files" ? "Uploading…" : files.length ? "Add another file" : "Upload files"}
              <input type="file" hidden multiple accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => addFiles(e.target.files)} disabled={busy !== null} />
            </label>
          )}
        </div>
      </div>
      <label className="field">Anything else? <span className="hint">Optional. What you sell, who it&rsquo;s for, what makes you different. The more detail, the better the posts.</span><textarea name="source" rows={5} maxLength={60000} placeholder="Paste or write anything that describes the business…" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-ink btn-lg" type="submit" disabled={busy !== null}>{busy === "read" ? "Reading your business… (about a minute)" : "Continue"}</button></div>
    </form>
  );

  if (step === 2 && p) return (
    <section className="card stack" style={{ gap: 18, padding: 26 }}>
      {bar}
      {head(2, "Here’s what we learned", "You can change any of this later in the Brand kit. Posts only ever use facts listed here.")}
      {readNote && <p className={readNote.ok ? "notice" : "error"} role="status">{readNote.text}</p>}
      {p.oneLiner && <p style={{ fontSize: 17 }}>{p.oneLiner}</p>}
      <div className="ideas" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 300px), 1fr))" }}>
        {([["Voice", p.voice.traits], ["Audience", p.audience], ["Content themes", p.pillars.map((x) => x.name)], ["Facts posts can use", p.facts]] as const).map(([h, items]) => (
          <div key={h} className="idea"><h3 style={{ fontSize: 16 }}>{h}</h3>{items.length ? <div className="tags">{items.slice(0, 8).map((t) => <span key={t}>{t}</span>)}</div> : <p>Nothing found. Add it in the Brand kit.</p>}</div>
        ))}
      </div>
      <div className="row"><button className="btn btn-ink btn-lg" type="button" onClick={() => go(3)}>Looks right</button></div>
    </section>
  );

  if (step === 3 && brand) return (
    <section className="card stack" style={{ gap: 18, padding: 26 }}>
      {bar}
      {head(3, "Your look", <>{logos.light ? "We found these. Check them, or swap in your own." : "Add your logo and check the colours."} Every post uses them.</>)}
      {colors && <LogoUpload colors={colors} light={logos.light} dark={logos.dark} onChange={setLogos} />}
      {colors && <ColourPicker colors={colors} onChange={setColors} />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-ink btn-lg" type="button" onClick={saveLook} disabled={busy !== null}>{busy === "look" ? "Saving…" : "Continue"}</button></div>
    </section>
  );

  if (step === 4 && brand) return (
    <section className="card stack" style={{ gap: 18, padding: 26 }}>
      {bar}
      {head(4, "Connect your accounts", "Connect Instagram, LinkedIn and TikTok so approved posts go out on their own, on time. Instagram needs a Business or Creator account (free to switch in the Instagram app).")}
      <SocialAccounts brand={brand} back={`/setup?brand=${brand.id}&step=4`} onChange={setAccounts} />
      <div className="row" style={{ gap: 10 }}>
        <button className="btn btn-ink btn-lg" type="button" onClick={() => go(5)}>{accounts.length ? "Continue" : "Skip for now"}</button>
        {!accounts.length && <span className="small muted">Without accounts, you can download each post and share it yourself.</span>}
      </div>
    </section>
  );

  if (step === 5 && brand) return (
    <section className="card stack" style={{ gap: 18, padding: 26 }}>
      {bar}
      {head(5, "When should we post?", "Pick the days. Three a week is a good start. Buzzbite picks the best time of day and learns what works for your audience; you can change it any time.")}
      <div className="days" role="group" aria-label="Posting days">
        {DAYS.map((d, i) => (
          <button key={d} type="button" aria-pressed={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>{d}</button>
        ))}
      </div>
      <div className="row" style={{ gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
<div className="seg" role="group" aria-label="When posts go out">
          <button type="button" aria-pressed={timeMode === "best"} onClick={() => setTimeMode("best")}>Best time (recommended)</button>
          <button type="button" aria-pressed={timeMode === "fixed"} onClick={() => setTimeMode("fixed")}>Same time every day</button>
        </div>
        {timeMode === "fixed" && <label className="field" style={{ maxWidth: 200 }}>Time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>}
        <span className="small muted">Time zone: {tz.replace(/_/g, " ")}</span>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-ink btn-lg" type="button" onClick={saveSchedule} disabled={busy !== null || !days.length}>{busy === "schedule" ? "Saving…" : "Continue"}</button></div>
    </section>
  );

  if (step === 6 && brand) return (
    <section className="card stack" style={{ gap: 18, padding: 26 }}>
      {bar}
      {head(6, "Your first posts", `Buzzbite will plan and write your next two weeks: ${days.length * 2} posts, each with its photo, video or design made for you. You review them and approve the ones you like.`)}
      <ul className="small" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
        <li>Writing takes a minute or two; photos and videos then appear over a few minutes.</li>
        <li>Nothing is posted until you approve it.</li>
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <button className="btn btn-ink btn-lg" type="button" onClick={planFirstPosts} disabled={busy !== null}>{busy === "plan" ? "Writing your first posts… (1–2 minutes)" : "Plan my first two weeks"}</button>
        <button className="btn btn-ghost" type="button" onClick={() => router.push(`/b/${brand.id}`)} disabled={busy !== null}>I&rsquo;ll plan later</button>
      </div>
    </section>
  );

  return <section className="card"><p>Loading…</p></section>;
}
