"use client";
import { useCallback, useEffect, useState } from "react";
import type { AdLaunch, AdResult, AdSet, MetaAdsAccount } from "@/lib/types";

type Choice = MetaAdsAccount & { usable: boolean; why: string | null };
type Status = { configured: boolean; allowed?: boolean; connected: MetaAdsAccount | null; choices: Choice[] };

const money = (n: number, cur: string) => {
  try { return new Intl.NumberFormat("en-GB", { style: "currency", currency: cur, maximumFractionDigits: n < 100 ? 2 : 0 }).format(n); } catch { return `${n} ${cur}`; }
};
const adsManager = (l: AdLaunch) => `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${l.adAccountId.replace(/^act_/, "")}&selected_campaign_ids=${l.campaignId}`;

/**
 * Runs an ad set on Facebook and Instagram through the brand's Meta ad account: connect once, choose a
 * budget, and Buzzbite creates one campaign with all three ads in one ad set (created paused unless the
 * owner chooses to start straight away). Afterwards: results per ad, and pause / switch on.
 */
export function MetaLaunch({ brandId, ad, owner, country, ready, exportImages, onLaunched }: {
  brandId: string; ad: AdSet; owner: boolean; country: string | null; ready: boolean;
  exportImages: (onStep: (text: string) => void) => Promise<{ feed: string; story: string }[]>;
  onLaunched: (launch: AdLaunch) => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState("");
  const [pick, setPick] = useState("");
  const [daily, setDaily] = useState(10);
  const [days, setDays] = useState(7);
  const [countries, setCountries] = useState(country ?? "GB");
  const [ageMin, setAgeMin] = useState(18);
  const [ageMax, setAgeMax] = useState(65);
  const [start, setStart] = useState(false);
  const [checked, setChecked] = useState(false);
  const [results, setResults] = useState<AdResult[] | null>(null);
  const launch = ad.launch;

  const load = useCallback(async () => {
    const res = await fetch(`/api/brands/${brandId}/meta-account`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.error ?? "Could not check the Meta connection.");
    setStatus(data);
    const first = (data.choices as Choice[]).find((c) => c.usable);
    if (first) setPick(`${first.accountId}|${first.adAccountId}`);
    if (data.connected) setDaily((d) => Math.max(d, data.connected.minDaily));
  }, [brandId]);

  const loadResults = useCallback(async () => {
    const res = await fetch(`/api/creative/${ad.id}/meta`);
    if (res.ok) setResults((await res.json()).results);
  }, [ad.id]);

  useEffect(() => { if (launch) void loadResults(); else void load(); }, [launch, load, loadResults]);

  async function connect() {
    setBusy("connect"); setError("");
    const res = await fetch(`/api/brands/${brandId}/meta-account`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ back: `/b/${brandId}/promote/${ad.id}` }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) { setBusy(null); return setError(data.error ?? "Could not open the Facebook login."); }
    window.location.href = data.url;
  }

  async function choose() {
    const [accountId, adAccountId] = pick.split("|");
    setBusy("choose"); setError("");
    const res = await fetch(`/api/brands/${brandId}/meta-account`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId, adAccountId }) });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setError(data.error ?? "Could not save the ad account.");
    await load();
  }

  async function go() {
    setBusy("launch"); setError("");
    try {
      const images = await exportImages(setStep);
      setStep("Creating the campaign in your Ads Manager…");
      const res = await fetch(`/api/creative/${ad.id}/launch`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          images, dailyBudget: daily, days, ageMin, ageMax, start, confirmed: true,
          countries: countries.split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Meta didn't accept the ads.");
      onLaunched(data.launch);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
    setStep(""); setBusy(null);
  }

  async function toggle(action: "pause" | "start") {
    setBusy(action); setError("");
    const res = await fetch(`/api/creative/${ad.id}/meta`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setError(data.error ?? "Could not change it.");
    onLaunched(data.launch);
  }

  // Running (or created paused): results and controls.
  if (launch) {
    const best = results && [...results].filter((r) => r.impressions >= 200 && r.clicks > 0).sort((a, b) => a.spend / a.clicks - b.spend / b.clicks)[0];
    return (
      <section className="card stack metalaunch">
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div>
            <strong>On Facebook &amp; Instagram · {launch.status === "active" ? "Running" : "Paused"}</strong>
            <p className="small muted" style={{ margin: 0 }}>
              {money(launch.dailyBudget, launch.currency)} a day until {new Date(launch.endDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {launch.countries.join(", ")} · ages {launch.ageMin}–{launch.ageMax}
              {launch.objective === "traffic" ? " · optimised for link clicks" : ""}
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <a className="btn btn-ghost" href={adsManager(launch)} target="_blank" rel="noreferrer">Open in Ads Manager</a>
            {owner && (launch.status === "active"
              ? <button className="btn" type="button" onClick={() => toggle("pause")} disabled={busy !== null}>{busy === "pause" ? "Pausing…" : "Pause"}</button>
              : <button className="btn btn-ink" type="button" onClick={() => { if (confirm(`Switch these ads on? Meta will spend up to ${money(launch.dailyBudget, launch.currency)} a day from your ad account.`)) void toggle("start"); }} disabled={busy !== null}>{busy === "start" ? "Starting…" : "Switch on"}</button>)}
          </div>
        </div>
        {launch.status === "paused" && <p className="small" style={{ margin: 0 }}>The ads are in your Ads Manager, paused. Check them there, then switch them on here or in Ads Manager. Meta reviews new ads, usually within a day.</p>}
        <table className="health">
          <thead><tr><th>Ad</th><th>Review</th><th>Spent</th><th>Seen</th><th>Clicks</th><th>Click rate</th><th>Cost per click</th></tr></thead>
          <tbody>
            {(results ?? launch.ads.map((a) => ({ variant: a.variant, status: "", review: "Loading…", spend: 0, impressions: 0, clicks: 0, conversions: 0 }))).map((r) => (
              <tr key={r.variant} className={best?.variant === r.variant ? "is-best" : ""}>
                <td>Ad {r.variant + 1}{best?.variant === r.variant ? " · best so far" : ""}</td>
                <td>{r.review || r.status || "–"}</td>
                <td>{money(r.spend, launch.currency)}</td>
                <td>{r.impressions.toLocaleString("en-GB")}</td>
                <td>{r.clicks.toLocaleString("en-GB")}</td>
                <td>{r.impressions ? `${((r.clicks / r.impressions) * 100).toFixed(2)}%` : "–"}</td>
                <td>{r.clicks ? money(r.spend / r.clicks, launch.currency) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <span className="small muted">Give it 5–7 days before judging. Then keep the best ad and pause the others in Ads Manager.</span>
          <button type="button" className="linkbtn" onClick={() => void loadResults()}>Refresh results</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    );
  }

  return (
    <section className="card stack metalaunch">
      <div>
        <strong>Run on Facebook &amp; Instagram</strong>
        <p className="small muted" style={{ margin: 0 }}>Buzzbite creates one campaign with all three ads, so Meta tests them against each other and spends more on the winner. Meta charges your own ad account; Buzzbite takes nothing from your ad spend.</p>
      </div>
      {!status ? <p className="small muted">Checking your Meta connection…</p>
        : !status.configured ? <p className="small muted">Running ads needs Zernio set up (ZERNIO_API_KEY).</p>
        : status.allowed === false ? <p className="small" style={{ margin: 0 }}>Publishing ads from Buzzbite comes with a paid plan. During your free trial, download these ads and run them yourself. <a href="/settings#billing">Choose a plan</a></p>
        : !owner ? <p className="small muted">Only the workspace owner can run ads.</p>
        : !status.connected ? (
          status.choices.length ? (
            <div className="stack" style={{ gap: 8 }}>
              <label className="stack" style={{ gap: 4 }}><span className="small muted">Which ad account should these ads run from?</span>
                <select value={pick} onChange={(e) => setPick(e.target.value)}>
                  {status.choices.map((c) => <option key={c.adAccountId} value={`${c.accountId}|${c.adAccountId}`} disabled={!c.usable}>{c.name} · {c.currency}{c.usable ? "" : ` (${c.why ?? "not usable"})`}</option>)}
                </select>
              </label>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn btn-ink" type="button" onClick={choose} disabled={!pick || busy !== null}>{busy === "choose" ? "Saving…" : "Use this ad account"}</button>
                <button className="btn btn-ghost" type="button" onClick={connect} disabled={busy !== null}>Connect a different one</button>
              </div>
            </div>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              <p className="small" style={{ margin: 0 }}>Connect the Facebook account that manages your Meta ad account and Facebook Page. You&rsquo;ll need a payment method on the ad account (set in Meta Ads Manager).</p>
              <div><button className="btn btn-ink" type="button" onClick={connect} disabled={busy !== null}>{busy === "connect" ? "Opening Facebook…" : "Connect Meta ad account"}</button></div>
            </div>
          )
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            <p className="small" style={{ margin: 0 }}>Ad account: <b>{status.connected.name}</b> ({status.connected.currency})</p>
            <div className="metaform">
              <label>Daily budget ({status.connected.currency})<input type="number" min={status.connected.minDaily} step={1} value={daily} onChange={(e) => setDaily(Math.max(0, Math.round(Number(e.target.value))))} /></label>
              <label>For how many days<input type="number" min={1} max={90} value={days} onChange={(e) => setDays(Math.max(1, Math.min(90, Math.round(Number(e.target.value)))))} /></label>
              <label>Countries<input type="text" value={countries} onChange={(e) => setCountries(e.target.value)} placeholder="GB, NG" /></label>
              <label>Ages<span className="metaages"><input type="number" min={18} max={65} value={ageMin} onChange={(e) => setAgeMin(Number(e.target.value))} /><span>to</span><input type="number" min={18} max={65} value={ageMax} onChange={(e) => setAgeMax(Number(e.target.value))} /></span></label>
            </div>
            <p className="small" style={{ margin: 0 }}>Up to <b>{money(daily * days, status.connected.currency)}</b> in total ({money(daily, status.connected.currency)} a day for {days} days), across all three ads. Feeds get the 4:5 images; Stories and Reels the 9:16 ones.{ad.goal === "sales" || ad.goal === "leads" ? " Meta optimises for link clicks; tracking sales or sign-ups needs the Meta Pixel on your website." : ""}</p>
            <label className="metacheck"><input type="checkbox" checked={start} onChange={(e) => setStart(e.target.checked)} /><span className="small">Start straight away (otherwise the ads are created paused, for you to check in Ads Manager first)</span></label>
            <label className="metacheck"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /><span className="small">I&rsquo;ve checked the ads: every claim, number and offer in them is true.</span></label>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn btn-ink" type="button" onClick={go} disabled={busy !== null || !checked || !ready || daily < status.connected.minDaily}>
                {busy === "launch" ? (step || "Working…") : start ? `Launch now · up to ${money(daily * days, status.connected.currency)}` : "Create in Ads Manager (paused)"}
              </button>
              {!ready && <span className="small muted">Waiting for the photo.</span>}
            </div>
          </div>
        )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
