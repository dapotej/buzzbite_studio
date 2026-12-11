"use client";
import { useEffect, useState } from "react";
import type { Learning, LearningKind, Learnings, PastPost } from "@/lib/pastPosts";
import type { Brand } from "@/lib/types";

const KIND: Record<LearningKind, string> = { voice: "Voice", hook: "Opening lines", format: "Format", topic: "Topic", fact: "Fact", avoid: "Avoid" };
const ORDER: LearningKind[] = ["voice", "hook", "format", "topic", "fact", "avoid"];
const PLATFORM: Record<string, string> = { instagram: "Instagram", tiktok: "TikTok", linkedin: "LinkedIn" };

/** Brand kit: what Buzzbite took from the brand's own past posts, with keep or ignore for each lesson. */
export function LearnedFromPosts({ brand }: { brand: Brand }) {
  const [data, setData] = useState<{ learnings: Learnings | null; posts: PastPost[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connected = brand.social.accounts.length > 0;

  useEffect(() => {
    fetch(`/api/brands/${brand.id}/learned`).then((r) => r.json()).then(setData).catch(() => setData({ learnings: null, posts: [] }));
  }, [brand.id]);

  async function run() {
    setBusy(true); setError("");
    const res = await fetch(`/api/brands/${brand.id}/learned`, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setError(body.error ?? "Could not read your posts. Try again.");
    else setData(body);
    setBusy(false);
  }
  async function toggle(item: Learning) {
    if (!data?.learnings) return;
    const items = data.learnings.items.map((i) => (i.id === item.id ? { ...i, keep: !i.keep } : i));
    setData({ ...data, learnings: { ...data.learnings, items } });
    await fetch(`/api/brands/${brand.id}/learned`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ item: item.id, keep: !item.keep }) }).catch(() => undefined);
  }

  const l = data?.learnings;
  const posts = data?.posts ?? [];
  const items = [...(l?.items ?? [])].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));

  return (
    <section className="card stack" id="learned">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2>Learned from your posts</h2>
          <p className="small muted">Buzzbite reads the posts you published before, scores each on its results and quality, and copies style only from your best ones. Weaker posts only teach what to avoid.</p>
        </div>
        {connected && <button type="button" className="btn" onClick={run} disabled={busy || !data}>{busy ? "Reading your posts… (about a minute)" : l ? "Read again" : "Read my posts"}</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      {!connected ? (
        <p className="small muted">Connect Instagram, TikTok or LinkedIn in Accounts and posting, and Buzzbite will read your past posts.</p>
      ) : !data ? (
        <p className="small muted">Loading…</p>
      ) : !l ? (
        <p className="small muted">Not read yet. It happens on its own after you connect an account; or read them now.</p>
      ) : l.verdict === "none" ? (
        <p className="small muted">We didn&rsquo;t find posts you published outside Buzzbite yet. New accounts can take a few hours to sync; we check again every day.</p>
      ) : (
        <>
          {l.summary && <p className={l.verdict === "learn" ? "" : "plan-note"}>{l.summary}</p>}
          {items.length > 0 && (
            <ul className="learned-list">
              {items.map((i) => (
                <li key={i.id} className={i.keep ? "" : "off"}>
                  <span className={`chip ${i.kind === "avoid" ? "chip-issue" : i.kind === "fact" ? "" : "chip-acc"}`}>{KIND[i.kind]}</span>
                  <span className="learned-text">{i.text}{i.platform && <span className="small muted"> · {PLATFORM[i.platform]} only</span>}</span>
                  <button type="button" className="linkbtn" aria-pressed={i.keep} onClick={() => toggle(i)}>{i.keep ? "Ignore" : "Use again"}</button>
                </li>
              ))}
            </ul>
          )}
          {posts.length > 0 && (
            <details>
              <summary className="small">The {l.posts} post{l.posts === 1 ? "" : "s"} we looked at</summary>
              <ul className="learned-posts">
                {posts.map((p) => {
                  const s = l.scores[p.key];
                  return (
                    <li key={p.key} title={s?.why}>
                      {p.thumbnail_url ? <img src={p.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : <span className="learned-noimg" />}
                      <span className="small"><b>{PLATFORM[p.platform] ?? p.platform}</b>{p.published_at ? ` · ${new Date(p.published_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}</span>
                      {s && <span className={`chip ${s.model ? "chip-ok" : ""}`}>{s.model ? "Style copied" : "Not copied"}</span>}
                      {s?.why && <span className="small muted">{s.why}</span>}
                      {p.url && <a className="small" href={p.url} target="_blank" rel="noreferrer">Open</a>}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
          <p className="small muted">Updated {new Date(l.analysed_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}. Only lessons you keep reach new posts.</p>
        </>
      )}
    </section>
  );
}
