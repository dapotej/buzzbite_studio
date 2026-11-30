"use client";
import { useState } from "react";

/** Internal: card payments mode, and the one-click live Stripe set-up. */
export function StripeLive({ mode, liveSetUpAt }: { mode: "off" | "test" | "live"; liveSetUpAt: string | null }) {
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  async function run() {
    setBusy(true); setError(""); setLog(null);
    try {
      const res = await fetch("/api/admin/stripe-live", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "The set-up failed.");
      setLog(data.log);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return (
    <section className="card stack">
      <h2 style={{ margin: 0, fontSize: 18 }}>Card payments (Stripe)</h2>
      {mode === "off" && <p className="small muted" style={{ margin: 0 }}>Off. Add STRIPE_SECRET_KEY in Vercel.</p>}
      {mode === "test" && <p className="small" style={{ margin: 0 }}><b>Test mode.</b> <span className="muted">Cards aren&rsquo;t really charged. To go live, replace STRIPE_SECRET_KEY in Vercel with the live secret key (sk_live_…), redeploy, then come back here and set it up.</span></p>}
      {mode === "live" && (
        <>
          <p className="small" style={{ margin: 0 }}>
            <b>Live key.</b>{" "}
            {liveSetUpAt
              ? <span className="muted">Set up on {new Date(liveSetUpAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}. Run it again after changing plan prices.</span>
              : <span className="muted">Not set up yet, so card checkout is switched off. This creates the plans and prices (USD and GBP), the customer portal and the payment webhook in your live Stripe account, and moves promo codes over.</span>}
          </p>
          <div><button className="btn btn-ink" type="button" onClick={run} disabled={busy}>{busy ? "Setting up…" : liveSetUpAt ? "Run the set-up again" : "Set up live Stripe"}</button></div>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {log && <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{log.length ? log.map((l) => <li key={l}>{l}</li>) : <li>Everything was already set up.</li>}</ul>}
    </section>
  );
}
