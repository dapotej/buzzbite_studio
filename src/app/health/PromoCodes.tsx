"use client";
import { useState } from "react";
import type { PromoStats } from "@/lib/promo";

/** Internal: create and switch off promo codes, and see how many sign-ups and customers each brought. */
export function PromoCodes({ initial }: { initial: PromoStats[] }) {
  const [promos, setPromos] = useState(initial);
  const [kind, setKind] = useState<"trial" | "discount">("trial");
  const [code, setCode] = useState("");
  const [days, setDays] = useState(30);
  const [pct, setPct] = useState(20);
  const [months, setMonths] = useState<number | "">(3);
  const [expires, setExpires] = useState("");
  const [maxUses, setMaxUses] = useState<number | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function call(method: string, body: unknown, key: string) {
    setBusy(key); setError("");
    const res = await fetch("/api/admin/promos", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setError(data.error ?? "Something went wrong."); return false; }
    setPromos(data.promos);
    return true;
  }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    const ok = await call("POST", {
      code, kind, note, expiresAt: expires || null, maxUses: maxUses === "" ? null : maxUses,
      ...(kind === "trial" ? { trialDays: days } : { percentOff: pct, months: months === "" ? null : months }),
    }, "create");
    if (ok) { setCode(""); setNote(""); }
  }
  const link = (c: string) => `https://buzzbite.io/?code=${encodeURIComponent(c)}`;

  return (
    <section className="card stack">
      <h2 style={{ margin: 0, fontSize: 18 }}>Promo codes</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Free-trial codes give extra free days to anyone, anywhere. Discount codes take a % off: on cards for the months you set, and in naira for as long as they subscribe (Paystack has no time-limited discounts).
        Share a code as a link, e.g. buzzbite.io/?code=SPRING30: it carries through to sign-up.
      </p>
      <form className="promo-form" onSubmit={create}>
        <div className="seg" role="group" aria-label="Kind">
          <button type="button" aria-pressed={kind === "trial"} onClick={() => setKind("trial")}>Free trial days</button>
          <button type="button" aria-pressed={kind === "discount"} onClick={() => setKind("discount")}>% off</button>
        </div>
        <label>Code<input type="text" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="SPRING30" maxLength={40} required /></label>
        {kind === "trial"
          ? <label>Free days<input type="number" min={15} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
          : <>
              <label>% off<input type="number" min={5} max={90} value={pct} onChange={(e) => setPct(Number(e.target.value))} /></label>
              <label>For months (cards)<input type="number" min={1} max={24} value={months} placeholder="Always" onChange={(e) => setMonths(e.target.value ? Number(e.target.value) : "")} /></label>
            </>}
        <label>Expires<input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></label>
        <label>Max uses<input type="number" min={1} value={maxUses} placeholder="No limit" onChange={(e) => setMaxUses(e.target.value ? Number(e.target.value) : "")} /></label>
        <label>Note<input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Creator partnership, Lagos event" maxLength={200} /></label>
        <button className="btn btn-ink" type="submit" disabled={busy !== null || code.trim().length < 3}>{busy === "create" ? "Creating…" : "Create code"}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {promos.length > 0 && (
        <table className="health"><thead><tr><th>Code</th><th>Gives</th><th>Used</th><th>Paying now</th><th>Ends</th><th>Link</th><th></th></tr></thead><tbody>
          {promos.map((p) => (
            <tr key={p.code} style={p.active ? undefined : { opacity: 0.5 }}>
              <td><b>{p.code}</b>{p.note && <><br /><span className="small muted">{p.note}</span></>}</td>
              <td>{p.kind === "trial" ? `${p.trial_days}-day trial` : `${p.percent_off}% off ${p.months ? `for ${p.months} mo (cards)` : "always"}`}</td>
              <td>{p.signups}{p.max_uses ? ` of ${p.max_uses}` : ""}</td>
              <td>{p.paying}</td>
              <td>{p.expires_at ? new Date(p.expires_at).toLocaleDateString("en-GB") : "–"}</td>
              <td><button type="button" className="linkbtn" onClick={() => navigator.clipboard.writeText(link(p.code))}>Copy link</button></td>
              <td><button type="button" className="linkbtn" onClick={() => call("PATCH", { code: p.code, active: !p.active }, p.code)} disabled={busy !== null}>{p.active ? "Switch off" : "Switch on"}</button></td>
            </tr>
          ))}
        </tbody></table>
      )}
    </section>
  );
}
