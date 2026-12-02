"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ScaledAd } from "./AdPreview";
import { MediaChoice, MediaPicker } from "./MediaPicker";
import { AD_GOALS, type AdGoal, type AdSet, type Brand, type LibraryItem } from "@/lib/types";

/** The Ads page: start an ad set, and every ad set made so far. */
export function AdsStudio({ brand, ads, photos, allowance, fromPost }: { brand: Brand; ads: AdSet[]; photos: LibraryItem[]; allowance: string; fromPost?: { id: string; title: string } }) {
  const router = useRouter();
  const [goal, setGoal] = useState<AdGoal>("sales");
  const [brief, setBrief] = useState("");
  const [offer, setOffer] = useState("");
  const [link, setLink] = useState("");
  const [mediaId, setMediaId] = useState("");
  const [picking, setPicking] = useState(false);
  const chosen = photos.find((p) => p.id === mediaId) ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!busy) return setSeconds(0);
    const t = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const res = await fetch(`/api/brands/${brand.id}/creative`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ goal, brief, offer, link, ...(mediaId ? { mediaId } : {}), ...(fromPost ? { postId: fromPost.id } : {}) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setBusy(false); return setError(data.error ?? "Could not write the ads. Try again."); }
    router.push(`/b/${brand.id}/promote/${data.id}`);
  }

  return (
    <div className="wrap">
      <div className="head">
        <div>
          <h1 className="title">Ads</h1>
          <p className="sub">Ready-to-run ads for Facebook, Instagram and LinkedIn: three different angles to test, in every size, with the ad text written for each platform. {allowance}</p>
        </div>
      </div>

      <form className="card stack promo-form" onSubmit={create}>
        <h2 style={{ margin: 0, fontSize: 18 }}>{fromPost ? `Ads from your post \u201c${fromPost.title}\u201d` : "New ad set"}</h2>
        {fromPost && <p className="small muted" style={{ margin: 0 }}>Buzzbite turns the post&rsquo;s message and photo into ads. Add anything it should know below. <Link href={`/b/${brand.id}/promote`}>Start from scratch instead</Link></p>}
        <div className="stack" style={{ gap: 6 }}>
          <span className="small muted">What should these ads do?</span>
          <div className="mfilters" role="group" aria-label="Goal" style={{ margin: 0, flexWrap: "wrap" }}>
            {(Object.keys(AD_GOALS) as AdGoal[]).map((g) => (
              <button key={g} type="button" className={`pill ${goal === g ? "is-on" : ""}`} aria-pressed={goal === g} onClick={() => setGoal(g)}>{AD_GOALS[g]}</button>
            ))}
          </div>
        </div>
        <label className="stack" style={{ gap: 6 }}>
          <span className="small muted">{fromPost ? "Anything to add? (optional)" : "What are you promoting? Who is it for?"}</span>
          <textarea rows={3} maxLength={600} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="e.g. Our airport screen packages for brands launching in Lagos this Christmas" />
        </label>
        <div className="promo-form-row">
          <label className="stack" style={{ gap: 6 }}>
            <span className="small muted">Offer (optional, only if it&rsquo;s real)</span>
            <input type="text" maxLength={160} value={offer} onChange={(e) => setOffer(e.target.value)} placeholder="e.g. 20% off bookings made in December" />
          </label>
          <label className="stack" style={{ gap: 6 }}>
            <span className="small muted">Where the ad links to</span>
            <input type="url" maxLength={300} value={link} onChange={(e) => setLink(e.target.value)} placeholder={brand.profile.website || "https://"} />
          </label>
        </div>
        {!fromPost && (
          <div className="stack" style={{ gap: 6 }}>
            <span className="small muted">Photo or video</span>
            <MediaChoice item={chosen} onChange={() => setPicking(true)} emptyLabel="Buzzbite makes a new photo" />
            {chosen?.kind === "video" && <span className="small muted">The animated versions play your clip behind the text; the still images use a frame from it.</span>}
          </div>
        )}
        <MediaPicker items={photos} open={picking} allowNew onClose={() => setPicking(false)} onPick={(m) => { setMediaId(m?.id ?? ""); setPicking(false); }} />
        {error && <p className="error" role="alert">{error}</p>}
        {busy && (
          <div className="promo-status" role="status">
            <span className="spinner" aria-hidden="true" />
            <div><strong>Writing your 3 ads… {seconds}s</strong><span>{seconds < 40 ? "This takes up to a minute. Keep this page open; the ads open by themselves when they're ready." : "Nearly there: still writing. Keep this page open."}</span></div>
          </div>
        )}
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn btn-ink" type="submit" disabled={busy}>{busy ? "Writing…" : "Make 3 ads"}</button>
        </div>
      </form>

      {ads.length === 0 ? (
        <div className="empty"><strong>No ads yet</strong>Make your first ad set above, or open any post and choose &ldquo;Make an ad from this&rdquo;.</div>
      ) : (
        <div className="lib">
          {ads.map((a) => (
            <Link key={a.id} href={`/b/${brand.id}/promote/${a.id}`} className="mtile" style={{ textDecoration: "none" }}>
              {a.spec.variants[0] && <ScaledAd brand={brand.profile} variant={a.spec.variants[0]} size="square" photo={a.image_url} focus={a.photo_focus} logoOnLight={brand.logo_on_light} logoOnDark={brand.logo_on_dark} />}
              <span className="row" style={{ gap: 6 }}><span className="chip">{AD_GOALS[a.goal]}</span><span className="chip">{a.spec.variants.length} ads</span></span>
              <strong style={{ fontSize: 14 }}>{a.spec.title}</strong>
              <span className="mdesc">{new Date(a.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {a.spec.audience}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
