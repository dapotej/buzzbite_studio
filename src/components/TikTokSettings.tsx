"use client";
import { useEffect, useState } from "react";
import type { TikTokChoice } from "@/lib/types";

type Info = {
  account: { name: string; username: string };
  nickname: string; canPostMore: boolean;
  privacy: { value: string; label: string }[];
  toggles: Record<"comments" | "duet" | "stitch", { enabled: boolean } | null>;
  promo: { value: string; label: string }[];
};
type Promo = TikTokChoice["promo"];

const MUSIC = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
const BRANDED = "https://www.tiktok.com/legal/page/global/bc-policy/en";
const PRIVACY_NAMES: Record<string, string> = {
  PUBLIC_TO_EVERYONE: "Everyone", MUTUAL_FOLLOW_FRIENDS: "Friends", FOLLOWER_OF_CREATOR: "Followers", SELF_ONLY: "Only me",
};

/**
 * TikTok's rules for apps that post for people: show which account it goes to, let them choose who
 * can see it and what others can do (nothing chosen for them), disclose promotion, and get their
 * consent on each post. Saved on the post; TikTok is skipped until it is.
 */
export function TikTokSettings({ brandId, video, saved, usual = null, action = "approving", disabled, onSave }: {
  brandId: string; video: boolean; saved: TikTokChoice | null | undefined; disabled: boolean;
  /** Last post's settings: shown for this post, and confirmed by approving (or scheduling) it with them on screen. */
  usual?: Omit<TikTokChoice, "confirmedAt"> | null;
  action?: "approving" | "scheduling";
  onSave: (choice: (Omit<TikTokChoice, "confirmedAt"> & { consent: true }) | null) => Promise<void>;
}) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(!saved && !usual);
  const [privacy, setPrivacy] = useState<string>(saved?.privacy ?? "");
  const [comments, setComments] = useState(saved?.comments ?? false);
  const [duet, setDuet] = useState(saved?.duet ?? false);
  const [stitch, setStitch] = useState(saved?.stitch ?? false);
  const [promoOn, setPromoOn] = useState(!!saved && saved.promo !== "none");
  const [promo, setPromo] = useState<Promo>(saved?.promo ?? "none");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setEditing(!saved && !usual); setConsent(false); }, [saved, usual]);
  useEffect(() => {
    if (!editing) return;
    let live = true;
    setError("");
    fetch(`/api/brands/${brandId}/social/tiktok?media=${video ? "video" : "photo"}`)
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!live) return; if (r.ok) setInfo(d); else setError(d.error ?? "Couldn't load your TikTok settings."); })
      .catch(() => live && setError("Couldn't load your TikTok settings."));
    return () => { live = false; };
  }, [brandId, video, editing]);

  const shown = saved ?? usual;
  if (shown && !editing) {
    const what = [PRIVACY_NAMES[shown.privacy] ?? shown.privacy, shown.comments ? "comments on" : "comments off",
      ...(video ? [shown.duet ? "duet on" : "duet off", shown.stitch ? "stitch on" : "stitch off"] : []),
      ...(shown.promo === "brand_organic" ? ["promotional content"] : shown.promo === "brand_content" ? ["paid partnership"] : [])];
    const startEditing = () => {
      // Changing starts from what's shown, so only the setting they want different needs touching.
      setPrivacy(shown.privacy); setComments(shown.comments); setDuet(shown.duet); setStitch(shown.stitch);
      setPromoOn(shown.promo !== "none"); setPromo(shown.promo);
      setEditing(true);
    };
    return (
      <div className="tiktok-box">
        <p className="small" style={{ margin: 0 }}>
          <strong>TikTok:</strong> {what.join(" · ")}{saved ? "." : ", as on your last TikTok post."}{" "}
          <button className="linklike" type="button" disabled={disabled} onClick={startEditing}>Change</button>
        </p>
        {!saved && (
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            By {action === "approving" ? "approving this post" : "posting or scheduling this post"} for TikTok, you confirm you&rsquo;ve checked it and agree to TikTok&rsquo;s <a href={MUSIC} target="_blank" rel="noreferrer">Music Usage Confirmation</a>.
          </p>
        )}
      </div>
    );
  }

  const promoOptions: { value: Promo; label: string; note: string }[] = [
    { value: "brand_organic", label: "Your brand", note: "Your post will be labeled “Promotional content”." },
    { value: "brand_content", label: "A paid partnership (another brand)", note: "Your post will be labeled “Paid partnership”." },
  ].filter((o) => !info?.promo.length || info.promo.some((p) => p.value === o.value)) as { value: Promo; label: string; note: string }[];
  const chosenPromo: Promo = promoOn ? promo : "none";
  const privateNotAllowed = chosenPromo === "brand_content";
  const ready = !!info && !!privacy && consent && (!promoOn || promo !== "none") && !(privateNotAllowed && privacy === "SELF_ONLY");

  async function save() {
    if (!ready) return;
    setBusy(true); setError("");
    try {
      await onSave({ privacy: privacy as TikTokChoice["privacy"], comments, duet: video && duet, stitch: video && stitch, promo: chosenPromo, consent: true });
      setEditing(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }

  const toggle = (key: "comments" | "duet" | "stitch", label: string, value: boolean, set: (v: boolean) => void) => {
    const t = info?.toggles[key];
    if (t === null || (key !== "comments" && !video)) return null;
    const off = t?.enabled === false;
    return (
      <label className="check">
        <input type="checkbox" checked={!off && value} disabled={off || disabled} onChange={(e) => set(e.target.checked)} />
        {label}{off && <span className="muted"> (turned off in your TikTok settings)</span>}
      </label>
    );
  };

  return (
    <div className="tiktok-box stack" style={{ gap: 10 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <strong className="small">TikTok settings for this post</strong>
        {info && <span className="small muted">Posting to {info.nickname || info.account.name}{info.account.username ? ` (@${info.account.username})` : ""}</span>}
      </div>
      {!info && !error && <p className="small muted" style={{ margin: 0 }}>Loading your TikTok settings…</p>}
      {info && !info.canPostMore && <p className="error small" style={{ margin: 0 }}>TikTok says this account can&rsquo;t post more right now (its daily limit). You can still confirm: the post goes out at its time if the limit has passed.</p>}
      {info && (
        <>
          <label className="small">Who can see this post
            <select value={privacy} onChange={(e) => setPrivacy(e.target.value)} disabled={disabled}>
              <option value="" disabled>Choose…</option>
              {info.privacy.map((p) => (
                <option key={p.value} value={p.value} disabled={privateNotAllowed && p.value === "SELF_ONLY"}>
                  {PRIVACY_NAMES[p.value] ?? p.label}{privateNotAllowed && p.value === "SELF_ONLY" ? " (not for paid partnerships)" : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="row" style={{ gap: 14 }}>
            {toggle("comments", "Allow comments", comments, setComments)}
            {toggle("duet", "Allow Duet", duet, setDuet)}
            {toggle("stitch", "Allow Stitch", stitch, setStitch)}
          </div>
          <label className="check">
            <input type="checkbox" checked={promoOn} disabled={disabled} onChange={(e) => { setPromoOn(e.target.checked); if (!e.target.checked) setPromo("none"); }} />
            This post promotes a brand, product or service
          </label>
          {promoOn && (
            <div className="stack" style={{ gap: 6, paddingLeft: 24 }}>
              {promoOptions.map((o) => (
                <label key={o.value} className="check">
                  <input type="radio" name="tiktok-promo" checked={promo === o.value} disabled={disabled} onChange={() => setPromo(o.value)} />
                  {o.label}
                </label>
              ))}
              {promo !== "none" && <span className="small muted">{promoOptions.find((o) => o.value === promo)?.note}</span>}
              {promo === "none" && <span className="small muted">Choose who the promotion is for.</span>}
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={consent} disabled={disabled} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              I&rsquo;ve checked this post. By posting, I agree to TikTok&rsquo;s{" "}
              {chosenPromo === "brand_content" && <><a href={BRANDED} target="_blank" rel="noreferrer">Branded Content Policy</a> and </>}
              <a href={MUSIC} target="_blank" rel="noreferrer">Music Usage Confirmation</a>.
            </span>
          </label>
          <p className="small muted" style={{ margin: 0 }}>TikTok may take a few minutes to process the post after it goes out.</p>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn" type="button" onClick={save} disabled={!ready || busy || disabled}>{busy ? "Saving…" : "Confirm for TikTok"}</button>
            {(saved || usual) && <button className="btn btn-ghost" type="button" onClick={() => setEditing(false)} disabled={busy}>Keep as it was</button>}
          </div>
        </>
      )}
      {error && <p className="error small" role="alert" style={{ margin: 0 }}>{error}</p>}
    </div>
  );
}
