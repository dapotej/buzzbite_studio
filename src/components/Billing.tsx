"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatPrice, type Currency, type Plan, type PlanId, type PlanStatus } from "@/lib/plans";

export function CopyLink({ label, url }: { label: string; url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-link">
      <span className="small">{label}</span>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <input type="text" readOnly value={url} aria-label="Link" onFocus={(e) => e.currentTarget.select()} />
        <button className="btn" type="button" onClick={async () => { await navigator.clipboard.writeText(url).catch(() => undefined); setCopied(true); }}>{copied ? "Copied" : "Copy"}</button>
      </div>
    </div>
  );
}

/** Plan cards in the workspace's currency: naira through Paystack, pounds or US dollars by card through Stripe. */
export function BillingPlans({ current, status, owner, currency, plans, ready, countryName }: {
  current: PlanId; status: PlanStatus; owner: boolean; currency: Currency;
  plans: (Plan & { id: "starter" | "growth" | "agency" })[]; ready: boolean; countryName: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const paid = current !== "trial" && current !== "internal" && current !== "free" && status !== "canceled";

  async function go(path: string, body?: unknown, key = path) {
    setBusy(key); setError("");
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) { setBusy(null); return setError(data.error ?? "Something went wrong. Try again."); }
    window.location.href = data.url;
  }

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="small muted">
          {currency === "ngn" ? "Prices in naira, paid with Paystack (card, bank transfer or USSD)" : currency === "gbp" ? "Prices in pounds, paid by card" : "Prices in US dollars, paid by card"}{countryName ? ` · ${countryName}` : ""}
        </span>
        {paid && owner && <button className="btn" type="button" onClick={() => go("/api/billing/manage", undefined, "manage")} disabled={busy !== null}>{busy === "manage" ? "Opening…" : "Manage billing"}</button>}
      </div>
      <div className="plans">
        {plans.map((p) => {
          const isCurrent = paid && current === p.id;
          return (
            <div key={p.id} className={`plan ${isCurrent ? "current" : ""}`}>
              <div className="row" style={{ justifyContent: "space-between" }}><strong>{p.name}</strong>{isCurrent && <span className="chip chip-ok">Your plan</span>}</div>
              <p className="price">{formatPrice(p, currency)}<span>/month</span></p>
              <p className="small muted">{p.blurb}</p>
              <ul>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
              {!isCurrent && (
                <button className="btn btn-ink" type="button" disabled={!owner || !ready || busy !== null}
                  onClick={() => go("/api/billing/checkout", { plan: p.id }, p.id)}>
                  {busy === p.id ? "Opening checkout…" : paid ? `Switch to ${p.name}` : `Choose ${p.name}`}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {!ready && <p className="small muted">Payments aren&rsquo;t switched on yet.</p>}
      {!owner && <p className="small muted">Only the workspace owner can change the plan.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

/** Agency: brands beyond the 3 included, each billed monthly. */
export function ExtraBrands({ count, included, used, owner, price, paystack }: {
  count: number; included: number; used: number; owner: boolean; price: string; paystack: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"add" | "remove" | null>(null);
  const [error, setError] = useState("");

  async function change(action: "add" | "remove") {
    if (action === "add" && !confirm(`Add a brand for ${price} a month?${paystack ? " You'll pay for it on Paystack." : " It's added to your card subscription, prorated for this month."}`)) return;
    if (action === "remove" && !confirm("Remove one extra brand? It comes off your next bill.")) return;
    setBusy(action); setError("");
    const res = await fetch("/api/billing/extra-brands", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setBusy(null); return setError(data.error ?? "Something went wrong. Try again."); }
    if (data.url) { window.location.href = data.url; return; }
    setBusy(null);
    router.refresh();
  }

  return (
    <div className="card stack" style={{ gap: 10, background: "var(--sunk)" }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div>
          <strong>Brands: {included + count}</strong>
          <p className="small muted" style={{ margin: 0 }}>
            {included} included{count ? ` + ${count} extra at ${price} a month each` : ""} · {used} in use. Each extra brand adds 30 posts, 8 videos and 1 reel a month.
          </p>
        </div>
        {owner && (
          <div className="row" style={{ gap: 6 }}>
            {count > 0 && <button className="btn btn-ghost" type="button" onClick={() => change("remove")} disabled={busy !== null}>{busy === "remove" ? "Removing…" : "Remove one"}</button>}
            <button className="btn btn-ink" type="button" onClick={() => change("add")} disabled={busy !== null}>{busy === "add" ? "Adding…" : `Add a brand · ${price}/month`}</button>
          </div>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

/** "Have a promo code?": extra trial days, or a discount applied when choosing a plan. */
export function PromoEntry({ current, initial = "" }: { current: string | null; initial?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(!!initial);
  const [code, setCode] = useState(initial.toUpperCase());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function apply(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const res = await fetch("/api/billing/promo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg({ ok: res.ok, text: res.ok ? data.message : data.error ?? "That code didn't work." });
    if (res.ok) router.refresh();
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      {current && <p className="small" style={{ margin: 0 }}>Promo code <b>{current}</b> is on your account.</p>}
      {!open ? (
        <button type="button" className="linkbtn" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>{current ? "Use a different promo code" : "Have a promo code?"}</button>
      ) : (
        <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={apply}>
          <input type="text" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Promo code" maxLength={40} aria-label="Promo code" style={{ maxWidth: 220 }} />
          <button className="btn" type="submit" disabled={busy || code.trim().length < 2}>{busy ? "Checking…" : "Apply"}</button>
        </form>
      )}
      {msg && <p className={msg.ok ? "notice" : "error"} role="status" style={{ margin: 0 }}>{msg.text}</p>}
    </div>
  );
}
