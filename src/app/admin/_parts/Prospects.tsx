"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Prospect } from "@/lib/prospects";

const LABEL: Record<Prospect["status"], string> = {
  new: "Not made", making: "Making…", ready: "Ready to check", sent: "Sent", claimed: "Signed up", failed: "Failed",
};
const when = (s: string | null) => (s ? new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const stale = (p: Prospect) => p.status === "making" && !!p.making_at && Date.now() - new Date(p.making_at).getTime() > 10 * 60_000;

/** Internal: free-post packs, from website sign-ups or added by hand. */
export function Prospects({ initial, initialAutoSend }: { initial: Prospect[]; initialAutoSend: boolean }) {
  const [list, setList] = useState(initial);
  const [auto, setAuto] = useState(initialAutoSend);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ email: "", name: "", company: "", website: "", note: "" });

  async function call(method: string, body: unknown, key: string) {
    setBusy(key); setError("");
    const res = await fetch("/api/admin/prospects", { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setError(data.error ?? "Something went wrong."); return false; }
    setList(data.prospects); setAuto(data.autoSend);
    return true;
  }

  // While a pack is being made, check every 10 seconds.
  const making = list.some((p) => p.status === "making" && !stale(p));
  useEffect(() => {
    if (!making) return;
    const t = setInterval(() => { void call("GET", null, "poll"); }, 10_000);
    return () => clearInterval(t);
  }, [making]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await call("POST", form, "add")) setForm({ email: "", name: "", company: "", website: "", note: "" });
  }
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const link = (p: Prospect) => `${window.location.origin}/p/${p.token}`;

  return (
    <>
      <section className="card stack">
        <div className="row" style={{ alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Sending</h2>
          <div className="seg" role="group" aria-label="When a pack is ready">
            <button type="button" aria-pressed={!auto} disabled={busy !== null} onClick={() => call("PATCH", { autoSend: false }, "auto")}>I check first</button>
            <button type="button" aria-pressed={auto} disabled={busy !== null} onClick={() => call("PATCH", { autoSend: true }, "auto")}>Send straight away</button>
          </div>
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          {auto
            ? "Packs are emailed as soon as they're made, usually within a few minutes of the request."
            : "Packs wait here for you. Open Edit posts to change anything, then Send. The page promises them within 2 working days."}
          {" "}Up to 25 packs a day are made automatically from website requests; any more wait here as Not made.
        </p>
      </section>

      <section className="card stack">
        <h2 style={{ margin: 0, fontSize: 18 }}>Make posts for someone</h2>
        <p className="small muted" style={{ margin: 0 }}>For a practice you met or want to approach. We read their website, set up their brand kit and make 4 posts: a carousel, a number graphic, a photo post and an explainer. Takes 2 to 4 minutes.</p>
        <form className="promo-form" onSubmit={add}>
          <label>Website<input type="text" value={form.website} onChange={set("website")} placeholder="theirpractice.co.uk" required /></label>
          <label>Email<input type="email" value={form.email} onChange={set("email")} placeholder="partner@theirpractice.co.uk" required /></label>
          <label>Their name<input type="text" value={form.name} onChange={set("name")} placeholder="Optional" /></label>
          <label>Business name<input type="text" value={form.company} onChange={set("company")} placeholder="From the website if empty" /></label>
          <label>Note<input type="text" value={form.note} onChange={set("note")} placeholder="e.g. Met at the ICAEW event" maxLength={300} /></label>
          <button className="btn btn-ink" type="submit" disabled={busy !== null}>{busy === "add" ? "Starting…" : "Make posts"}</button>
        </form>
      </section>

      {error && <p className="error" role="alert">{error}</p>}

      <section className="card stack" style={{ overflowX: "auto" }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Requests</h2>
        <p className="small muted" style={{ margin: 0 }}>Packs never include UGC-style videos on their own. For a prospect worth it, click Add a UGC video: make an avatar there, then add the video from the calendar&rsquo;s new-post menu. It shows on their page with the rest.</p>
        {list.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>None yet. Requests from buzzbite.io/accountants appear here.</p>
        ) : (
          <table className="health">
            <thead><tr><th>Asked</th><th>Business</th><th>Email</th><th>Status</th><th>Posts</th><th></th></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td>{when(p.created_at)}<br /><span className="small muted">{p.source === "admin" ? "Added by you" : p.source}</span></td>
                  <td><b>{p.company || p.domain || "–"}</b>{p.website && <><br /><a className="small" href={/^https?:/.test(p.website) ? p.website : `https://${p.website}`} target="_blank" rel="noopener">{p.domain || p.website}</a></>}{p.note && <><br /><span className="small muted">{p.note}</span></>}</td>
                  <td>{p.name && <>{p.name}<br /></>}<a href={`mailto:${p.email}`}>{p.email}</a></td>
                  <td>
                    <b>{stale(p) ? "Stuck" : LABEL[p.status]}</b>
                    {p.status === "failed" && p.error && <><br /><span className="small muted">{p.error}</span></>}
                    {p.sent_at && <><br /><span className="small muted">Sent {when(p.sent_at)}</span></>}
                    {p.viewed_at && <><br /><span className="small muted">Opened {when(p.viewed_at)}</span></>}
                    {p.claimed_at && <><br /><span className="small muted">Signed up {when(p.claimed_at)}</span></>}
                  </td>
                  <td>
                    {p.brand_id && p.status !== "claimed" && <><Link className="linkbtn" href={`/b/${p.brand_id}/review`}>Edit posts</Link><br /><Link className="linkbtn" href={`/b/${p.brand_id}/kit?tab=presenters`} title="Make an avatar here, then add a UGC-style video from the calendar’s new-post menu">Add a UGC video</Link><br /></>}
                    {(p.status === "ready" || p.status === "sent") && <><a className="linkbtn" href={`/p/${p.token}`} target="_blank" rel="noopener">Their page</a><br /><button type="button" className="linkbtn" onClick={() => navigator.clipboard.writeText(link(p))}>Copy link</button></>}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {(p.status === "ready" || p.status === "sent") && (
                      <button type="button" className="btn btn-ink" disabled={busy !== null} onClick={() => call("PATCH", { id: p.id, action: "send" }, p.id)}>
                        {busy === p.id ? "Sending…" : p.status === "sent" ? "Send again" : "Send"}
                      </button>
                    )}{" "}
                    {p.status !== "claimed" && (p.status !== "making" || stale(p)) && (
                      <button type="button" className="linkbtn" disabled={busy !== null} onClick={() => call("PATCH", { id: p.id, action: "make" }, `m${p.id}`)}>
                        {p.status === "new" ? "Make posts" : p.brand_id ? "Make new posts" : "Try again"}
                      </button>
                    )}
                    {(p.status === "ready" || p.status === "sent" || (p.status === "failed" && p.brand_id)) && (
                      <><br /><button type="button" className="linkbtn" disabled={busy !== null} title="Makes the other three posts again and keeps the explainer video" onClick={() => call("PATCH", { id: p.id, action: "make", keepExplainer: true }, `k${p.id}`)}>
                        {busy === `k${p.id}` ? "Starting…" : "New posts, keep explainer"}
                      </button></>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
