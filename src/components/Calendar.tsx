"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScaledPost } from "./PostThumb";
import { WEEKDAYS, type Brand, type Post, type TrendItem } from "@/lib/types";

export type CalendarIdea = TrendItem & { index: number; reportId: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const dow = (s: string) => (new Date(s + "T00:00:00Z").getUTCDay() + 6) % 7;
const fmt = (s: string, o: Intl.DateTimeFormatOptions) => new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
const STATUS: Record<Post["status"], [string, string]> = {
  making: ["chip-making", "Creating…"], review: ["chip-wait", "To review"], approved: ["chip-ok", "Approved"], posted: ["chip", "Posted"],
};
function chipFor(p: Post): [string, string] {
  if (p.issue) return ["chip-issue", "Needs attention"];
  if (p.status === "approved") {
    if (p.publishing.state === "failed") return ["chip-fail", "Failed"];
    if (p.publishing.error) return ["chip-fail", "Not scheduled"];
    if (p.publishing.state === "scheduled") return ["chip-sched", "Scheduled"];
    if (p.publishing.state === "preparing") return ["chip-sched", "Getting ready"];
    if (p.publishing.state === "publishing") return ["chip-sched", "Posting…"];
  }
  return STATUS[p.status];
}

export function Calendar({ brand, posts: serverPosts, ideas, today, view, monthStart, monthEnd, gridStart, gridEnd }: {
  brand: Brand; posts: Post[]; ideas: CalendarIdea[]; today: string; view: "month" | "week";
  monthStart: string; monthEnd: string; gridStart: string; gridEnd: string;
}) {
  const router = useRouter();
  const [days, setDays] = useState(brand.settings.days);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const polling = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [brief, setBrief] = useState("");
  const [format, setFormat] = useState<"any" | "photo" | "video" | "reel" | "carousel" | "graphic" | "talk" | "explainer">("any");
  // Dragging a post to another day: moved dates show immediately, then save.
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const [overDay, setOverDay] = useState<string | null>(null);
  const posts = useMemo(() => serverPosts.map((p) => (moved[p.id] ? { ...p, publish_on: moved[p.id] } : p)), [serverPosts, moved]);
  useEffect(() => { setMoved({}); }, [serverPosts]);

  /** Moves a post to a day. If that day has exactly one other post that can move, the two swap days. */
  async function moveTo(postId: string, date: string) {
    const p = posts.find((x) => x.id === postId);
    if (!p || p.publish_on === date) return;
    const there = posts.filter((x) => x.publish_on === date && x.id !== postId);
    const swap = p.publish_on && there.length === 1 && there[0].status !== "posted" ? there[0] : null;
    const plan: [string, string][] = [[postId, date], ...(swap ? [[swap.id, p.publish_on!] as [string, string]] : [])];
    setMoved((m) => ({ ...m, ...Object.fromEntries(plan) }));
    const results = await Promise.all(plan.map(([id, d]) =>
      fetch(`/api/posts/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ publish_on: d }) }).then((r) => r.ok).catch(() => false)));
    if (results.some((ok) => !ok)) { setMoved({}); setError("Could not move the post. Try again."); router.refresh(); return; }
    const day = (d: string) => fmt(d, { weekday: "short", day: "numeric", month: "short" });
    setToast(swap ? `Swapped: this post is now on ${day(date)}, "${swap.title || "the other post"}" on ${day(p.publish_on!)}.` : `Moved to ${day(date)}.`);
    router.refresh();
  }

  // Phones: drag a post by its handle with a finger, or tap the handle to pick a day.
  const [touch, setTouch] = useState<{ id: string; title: string; x: number; y: number; startX: number; startY: number; moving: boolean } | null>(null);
  const [moveSheet, setMoveSheet] = useState<string | null>(null);
  const scrollDir = useRef(0);
  const lastPoint = useRef<[number, number]>([0, 0]);
  const dayAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest("[data-date]") as HTMLElement | null)?.dataset.date ?? null;
  useEffect(() => {
    if (!touch?.moving) return;
    let raf = 0;
    const tick = () => {
      if (scrollDir.current) {
        window.scrollBy(0, scrollDir.current * 14);
        // The list moves under a still finger: keep the highlighted day in step.
        const d = dayAt(...lastPoint.current);
        setOverDay(d && d >= today ? d : null);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [touch?.moving]);
  function handleDown(e: React.PointerEvent<HTMLButtonElement>, p: Post) {
    if (p.status === "posted") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setTouch({ id: p.id, title: p.title || p.spec.headline.replace(/\*/g, ""), x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moving: false });
  }
  function handleMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (!touch) return;
    const moving = touch.moving || Math.hypot(e.clientX - touch.startX, e.clientY - touch.startY) > 8;
    setTouch({ ...touch, x: e.clientX, y: e.clientY, moving });
    if (!moving) return;
    lastPoint.current = [e.clientX, e.clientY];
    scrollDir.current = e.clientY < 110 ? -1 : e.clientY > window.innerHeight - 140 ? 1 : 0;
    const d = dayAt(e.clientX, e.clientY);
    setOverDay(d && d >= today ? d : null);
  }
  function handleUp() {
    if (!touch) return;
    scrollDir.current = 0;
    if (!touch.moving) setMoveSheet(touch.id);
    else if (overDay && overDay >= today) void moveTo(touch.id, overDay);
    setTouch(null); setOverDay(null);
  }

  async function createFromIdea(idea: CalendarIdea, date: string) {
    setBusy(`day-${date}`); setError("");
    try {
      const res = await fetch(`/api/brands/${brand.id}/trends/add`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reportId: idea.reportId, index: idea.index, date }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not create the post.");
      setPick(null);
      setToast("Post created from the idea. Its photo or video is being made now.");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(null); }
  }

  async function createFor(date: string) {
    setBusy(`day-${date}`); setError("");
    try {
      const res = await fetch(`/api/brands/${brand.id}/posts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date, brief, format }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not create the post.");
      setPick(null); setBrief(""); setFormat("any");
      setToast("Post created. Its photo or video is being made now.");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(null); }
  }

  const byDay = useMemo(() => {
    const m = new Map<string, Post[]>();
    for (const p of posts) if (p.publish_on) m.set(p.publish_on, [...(m.get(p.publish_on) ?? []), p]);
    return m;
  }, [posts]);
  const making = posts.some((p) => p.status === "making");
  // Pick up the results of posts that were due to go out, and keep checking while any are due today.
  const dueNow = brand.social.accounts.length > 0 && posts.some((p) => (p.publishing.state === "scheduled" || p.publishing.state === "publishing") && p.publish_on !== null && p.publish_on <= today);
  useEffect(() => {
    if (!dueNow) return;
    let stop = false;
    const run = async () => {
      const data = await fetch(`/api/brands/${brand.id}/sync`, { method: "POST" }).then((r) => r.json()).catch(() => ({}));
      if (!stop && data.changed) router.refresh();
    };
    run();
    const t = setInterval(run, 60_000);
    return () => { stop = true; clearInterval(t); };
  }, [dueNow, brand.id, router]);
  const needsAttention = posts.filter((p) => p.issue).length;

  async function retryAll() {
    setBusy("retry"); setError("");
    const res = await fetch(`/api/brands/${brand.id}/retry-all`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setError(data.error ?? "Could not try again.");
    if (data.failed) setError(data.issue ?? "Some photos still could not be made.");
    else setToast(`Trying again for ${data.retried} posts. Photos appear in a minute or two.`);
    router.refresh();
  }
  const toReview = posts.filter((p) => p.status === "review").length;
  // Days from today (or the month start) to the month end that still need a post.
  const fillFrom = monthStart > today ? monthStart : addDays(today, 1);
  const openDays: string[] = [];
  for (let d = fillFrom; d <= monthEnd; d = addDays(d, 1)) if (days.includes(dow(d)) && !byDay.has(d)) openDays.push(d);
  const monthName = fmt(monthStart, { month: "long" });
  // Phone agenda: this month's days that have posts or are posting days still to come.
  const agendaDays: string[] = [];
  for (let d = monthStart; d <= monthEnd; d = addDays(d, 1)) if (byDay.has(d) || (days.includes(dow(d)) && d >= today)) agendaDays.push(d);

  // While photos and clips are being made, check on them every 6 seconds.
  useEffect(() => {
    if (!making) return;
    const tick = async () => {
      await fetch(`/api/brands/${brand.id}/advance`, { method: "POST" }).catch(() => undefined);
      router.refresh();
    };
    polling.current = setTimeout(tick, 6000);
    return () => { if (polling.current) clearTimeout(polling.current); };
  }, [making, posts, brand.id, router]);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 2600); return () => clearTimeout(t); }, [toast]);

  async function toggleDay(d: number) {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort();
    if (!next.length) return;
    setDays(next);
    await fetch(`/api/brands/${brand.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ settings: { ...brand.settings, days: next } }) });
    router.refresh();
  }

  async function fill() {
    setBusy("fill"); setError(""); setProgress(0.05);
    const total = openDays.length;
    let remaining = total;
    try {
      while (remaining > 0) {
        const res = await fetch(`/api/brands/${brand.id}/fill`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: fillFrom, to: monthEnd }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? "Could not create the posts.");
        if (!data.made) break;
        remaining = data.remaining;
        setProgress(Math.max(0.05, (total - remaining) / total));
        router.refresh();
      }
      setToast(`${total - remaining} posts created. Photos and videos are being made now.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null); setProgress(0); router.refresh();
    }
  }

  const prev = fmt(addDays(monthStart, -1), { year: "numeric", month: "2-digit" }).split("/").reverse().join("-");
  const next = fmt(addDays(monthEnd, 1), { year: "numeric", month: "2-digit" }).split("/").reverse().join("-");
  const weekStart = view === "week" ? (today >= gridStart && today <= gridEnd ? addDays(today, -dow(today)) : gridStart) : gridStart;
  const rows: string[][] = [];
  for (let w = weekStart; w <= (view === "week" ? weekStart : gridEnd); w = addDays(w, 7)) rows.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)));

  return (
    <div className="wrap">
      <div className="head">
        <div>
          <div className="row" style={{ gap: 6 }}>
            <Link className="btn btn-ghost" href={`/b/${brand.id}?m=${prev}&view=${view}`} aria-label="Previous month">←</Link>
            <h1 className="title">{fmt(monthStart, { month: "long", year: "numeric" })}</h1>
            <Link className="btn btn-ghost" href={`/b/${brand.id}?m=${next}&view=${view}`} aria-label="Next month">→</Link>
          </div>
          <p className="sub">
            {posts.length === 0
              ? `Choose your posting days. Buzzbite creates ${monthName}'s posts for you: photos, videos and captions, in ${brand.name}'s look.`
              : making ? "Photos and videos are being created. Posts move to review as they finish."
              : toReview ? `${toReview} post${toReview === 1 ? " is" : "s are"} waiting for your OK.` : "Everything this month is approved."}
          </p>
        </div>
        <div className="row">
          <div className="seg view-seg" role="group" aria-label="View">
            <Link href={`/b/${brand.id}?m=${monthStart.slice(0, 7)}&view=month`} aria-current={view === "month" ? "page" : undefined}>Month</Link>
            <Link href={`/b/${brand.id}?m=${monthStart.slice(0, 7)}&view=week`} aria-current={view === "week" ? "page" : undefined}>Week</Link>
          </div>
          {toReview > 0 && <Link className="btn btn-ink" href={`/b/${brand.id}/review`}>Review {toReview} post{toReview === 1 ? "" : "s"}</Link>}
        </div>
      </div>

      {needsAttention > 0 && (
        <div className="issue" role="alert" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ flex: 1, minWidth: 220 }}>{needsAttention} post{needsAttention === 1 ? "" : "s"} could not get a photo or video. Open one to see why, or try them all again.</span>
          <button className="btn" type="button" onClick={retryAll} disabled={busy !== null}>{busy === "retry" ? "Trying again…" : "Try all again"}</button>
        </div>
      )}

      <section className="pilot" aria-label="Posting plan">
        <div>
          <div className="pilot-label">Post on</div>
          <div className="days" role="group" aria-label="Posting days">
            {WEEKDAYS.map((d, i) => <button key={d} type="button" aria-pressed={days.includes(i)} aria-label={d} onClick={() => toggleDay(i)}>{d[0]}</button>)}
          </div>
        </div>
        <div>
          <div className="pilot-label">Mix</div>
          <div className="row" style={{ gap: 6 }}><span className="chip chip-acc">Photos</span><span className="chip chip-acc">Video</span><span className="chip chip-acc">Graphics</span><span className="chip">{days.length} a week</span></div>
        </div>
        <span className="spacer" />
        {openDays.length > 0 ? (
          <button className="btn btn-ink btn-lg" type="button" onClick={fill} disabled={busy !== null}>
            {busy === "fill" ? `Writing posts… ${Math.round(progress * 100)}%` : posts.length ? `Fill ${openDays.length} empty days` : `Create ${monthName}'s posts`}
          </button>
        ) : <span className="chip chip-ok">Every posting day has a post</span>}
        {busy === "fill" && <div className="progress" aria-hidden="true"><div style={{ width: `${progress * 100}%` }} /></div>}
        {error && <p className="error" role="alert" style={{ flexBasis: "100%" }}>{error}</p>}
      </section>

      {/* Phones: a list of the month's posting days instead of the grid. */}
      <ol className="agenda" aria-label={`${monthName} posts`}>
        {agendaDays.length === 0 && <li className="agenda-empty">No posting days left this month. Choose days above, or go to next month.</li>}
        {agendaDays.map((date) => {
          const dayPosts = byDay.get(date) ?? [];
          return (
            <li key={date} data-date={date} className={`agenda-day ${date === today ? "today" : ""} ${touch?.moving && overDay === date ? "drop" : ""}`}>
              <div className="agenda-date"><strong>{fmt(date, { weekday: "short" })}</strong><span>{fmt(date, { day: "numeric", month: "short" })}</span></div>
              <div className="agenda-posts">
                {dayPosts.map((p) => (
                  <div key={p.id} className={`agenda-row ${touch?.moving && touch.id === p.id ? "is-dragging" : ""}`}>
                    <Link href={`/b/${brand.id}/review?post=${p.id}`} className="agenda-post">
                      <span className="agenda-thumb"><ScaledPost brand={brand.profile} spec={p.spec} logoOnLight={brand.logo_on_light} logoOnDark={brand.logo_on_dark} animate={false} badge={false} /></span>
                      <span className="agenda-text"><strong>{p.title || p.spec.headline.replace(/\*/g, "")}</strong><span className={`chip ${chipFor(p)[0]}`}>{chipFor(p)[1]}</span></span>
                    </Link>
                    {p.status !== "posted" && (
                      <button type="button" className="agenda-handle" aria-label={`Move "${p.title || "post"}" to another day`}
                        onPointerDown={(e) => handleDown(e, p)} onPointerMove={handleMove} onPointerUp={handleUp} onPointerCancel={() => { scrollDir.current = 0; setTouch(null); setOverDay(null); }}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setMoveSheet(p.id); } }}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
                      </button>
                    )}
                  </div>
                ))}
                {date >= today && (
                  <button type="button" className={dayPosts.length ? "agenda-add" : "agenda-slot"} onClick={() => setPick(date)} disabled={busy !== null}>
                    {busy === `day-${date}` ? "Creating…" : busy === "fill" && !dayPosts.length ? "Writing…" : dayPosts.length ? "+ Add another post" : "+ Create post"}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="cal-wrap">
        <div className={`cal ${view === "week" ? "week" : ""}`}>
          <div className="cal-head">{WEEKDAYS.map((d) => <div key={d}>{d}</div>)}</div>
          {rows.map((r) => (
            <div className="cal-row" key={r[0]}>
              {r.map((date) => {
                const dayPosts = byDay.get(date) ?? [];
                const inMonth = date >= monthStart && date <= monthEnd;
                const planned = days.includes(dow(date)) && inMonth && date > today;
                const canAdd = date >= today;
                return (
                  <div key={date} className={`cell ${inMonth ? "" : "out"} ${date === today ? "today" : ""} ${overDay === date && dragging ? "drop" : ""}`}
                    onDragOver={(e) => { if (dragging && canAdd) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (overDay !== date) setOverDay(date); } }}
                    onDragLeave={() => setOverDay((d) => (d === date ? null : d))}
                    onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/x-post") || dragging; setOverDay(null); setDragging(null); if (id && canAdd) moveTo(id, date); }}>
                    <span className="dnum">{fmt(date, { day: "numeric" })}{date.endsWith("-01") ? " " + fmt(date, { month: "short" }) : ""}</span>
                    {dayPosts.map((p) => (
                      <Link key={p.id} href={`/b/${brand.id}/review?post=${p.id}`} className={`cpost ${dragging === p.id ? "is-dragging" : ""}`} aria-label={p.title || "Post"}
                        draggable={p.status !== "posted"} onDragStart={(e) => { e.dataTransfer.setData("text/x-post", p.id); e.dataTransfer.effectAllowed = "move"; setDragging(p.id); }}
                        onDragEnd={() => { setDragging(null); setOverDay(null); }}>
                        <ScaledPost brand={brand.profile} spec={p.spec} logoOnLight={brand.logo_on_light} logoOnDark={brand.logo_on_dark} animate={false} />
                        <span className={`st chip ${chipFor(p)[0]}`}>{chipFor(p)[1]}</span>
                      </Link>
                    ))}
                    {!dayPosts.length && planned && (
                      <button type="button" className="slot-add" onClick={() => setPick(date)} disabled={busy !== null}>
                        {busy === "fill" ? "Writing…" : busy === `day-${date}` ? "Creating…" : "+ Create post"}
                      </button>
                    )}
                    {canAdd && (dayPosts.length > 0 || !planned) && (
                      <button type="button" className="day-add" onClick={() => setPick(date)} disabled={busy !== null} aria-label={`Create a post for ${fmt(date, { weekday: "long", day: "numeric", month: "long" })}`}>
                        {busy === `day-${date}` ? "Creating…" : "+ Add post"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {pick && (
        <div className="dialog-back" onClick={(e) => { if (e.target === e.currentTarget && !busy) setPick(null); }}>
          <form className="dialog sheet-dialog card" role="dialog" aria-modal="true" aria-labelledby="day-title" onSubmit={(e) => { e.preventDefault(); createFor(pick); }}>
            <div className="sheet-head">
              <h2 id="day-title">New post <span className="muted">· {fmt(pick, { weekday: "short", day: "numeric", month: "short" })}</span></h2>
              <button type="button" className="sheet-x" onClick={() => setPick(null)} disabled={busy !== null} aria-label="Close">&times;</button>
            </div>
            <div className="sheet-body stack">
              <label className="field">What should it be about? <span className="hint">Optional. Leave empty and Buzzbite picks the best topic for the day.</span>
                <textarea rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} maxLength={1000} placeholder="e.g. Our new airport screens in Abuja" />
              </label>
              <div className="stack" style={{ gap: 8 }}>
                <span className="small" style={{ fontWeight: 600 }}>Type of post</span>
                <div className="fmt-grid" role="group" aria-label="Type of post">
                  {([
                    ["any", "Let Buzzbite choose", "The best fit for the topic"],
                    ["photo", "Photo", "A photo with your words"],
                    ["video", "Video", "A photo brought to life"],
                    ["reel", "Reel", "Scenes, voice-over, music"],
                    ["carousel", "Carousel", "Swipeable slides"],
                    ["graphic", "Graphic", "Bold design, no photo"],
                    ["explainer", "Explainer", "Animated, with a voice-over"],
                    ...(brand.presenters.length ? [["talk", "UGC-style video", "Your avatar, filmed on a phone"] as const] : []),
                  ] as const).map(([k, l, d]) => (
                    <button key={k} type="button" aria-pressed={format === k} onClick={() => setFormat(k)} className={k === "any" ? "fmt-wide" : undefined}>
                      <b>{l}</b><span>{d}</span>
                    </button>
                  ))}
                </div>
              </div>
              {ideas.length > 0 ? (
                <div className="stack" style={{ gap: 8 }}>
                  <span className="small" style={{ fontWeight: 600 }}>Or start from a Trend radar idea</span>
                  <div className="idea-pick">
                    {ideas.slice(0, 6).map((i) => (
                      <button key={`${i.reportId}-${i.index}`} type="button" onClick={() => createFromIdea(i, pick)} disabled={busy !== null}>
                        <span className="row" style={{ gap: 6 }}>
                          <span className={`chip ${i.urgency === "this week" ? "chip-wait" : ""}`}>{i.urgency}</span>
                          <span className="chip">{i.format}</span>
                        </span>
                        <b>{i.title}</b>
                        <span className="small muted idea-rec">{i.recommendation}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="small muted">No trend ideas yet. <Link href={`/b/${brand.id}/trends`}>Find ideas in Trend radar</Link>.</p>
              )}
            </div>
            <div className="sheet-foot">
              {error && <p className="error" role="alert">{error}</p>}
              {busy?.startsWith("day-") && <CreateProgress format={format} brief={brief} />}
              <button className="btn btn-ink" type="submit" disabled={busy !== null}>{busy ? "Creating the post…" : "Create post"}</button>
            </div>
          </form>
        </div>
      )}
      {touch?.moving && (
        <div className="drag-ghost" style={{ left: touch.x, top: touch.y }} aria-hidden="true">{touch.title}</div>
      )}
      {moveSheet && (() => {
        const p = posts.find((x) => x.id === moveSheet);
        if (!p) return null;
        const options = agendaDays.filter((d) => d >= today && d !== p.publish_on);
        return (
          <div className="dialog-back" onClick={(e) => { if (e.target === e.currentTarget) setMoveSheet(null); }}>
            <div className="dialog card stack move-sheet" role="dialog" aria-modal="true" aria-labelledby="move-title">
              <h2 id="move-title">Move &ldquo;{p.title || "this post"}&rdquo;</h2>
              <p className="small muted">Pick a day. If a post is already there, the two swap.</p>
              <ul>
                {options.map((d) => {
                  const there = byDay.get(d) ?? [];
                  return (
                    <li key={d}>
                      <button type="button" onClick={() => { setMoveSheet(null); void moveTo(p.id, d); }}>
                        <b>{fmt(d, { weekday: "short", day: "numeric", month: "short" })}</b>
                        <span className="small muted">{there.length ? (there.length === 1 ? `Swap with "${there[0].title}"` : `${there.length} posts`) : "Free"}</span>
                      </button>
                    </li>
                  );
                })}
                {options.length === 0 && <li className="small muted">No other posting days left this month.</li>}
              </ul>
              <button type="button" className="btn" onClick={() => setMoveSheet(null)}>Cancel</button>
            </div>
          </div>
        );
      })()}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

/** An estimate of how far along writing a new post is (the server answers in one go, so this goes by typical times). */
function CreateProgress({ format, brief }: { format: string; brief: string }) {
  const [t, setT] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setT((Date.now() - start) / 1000), 250);
    return () => clearInterval(id);
  }, []);
  // A brief may be about a film, match or trend: the server looks up what people are saying first.
  const research = brief.trim() ? 35 : 0;
  // Then the editor checks the draft (and fixes it if needed): about half a minute.
  const expected = research + 30 + (format === "explainer" ? 90 : format === "reel" || format === "talk" || format === "carousel" ? 50 : 35);
  const f = Math.min(0.95, 1 - Math.exp(-2.2 * (t / expected)));
  const steps = format === "explainer"
    ? ["Writing the post", "Writing the explainer script", "Starting the voice-over"]
    : ["Writing the post", "Designing it", "Starting its photo or video"];
  const all = [...(research ? ["Checking what people are saying about it"] : []), steps[0], "Editor checking it", ...steps.slice(1)];
  const cut = research ? [0.25, 0.5, 0.7, 0.88] : [0.35, 0.6, 0.85];
  const step = all[cut.filter((c) => f >= c).length];
  return (
    <div className="create-progress" role="status" aria-live="polite">
      <div className="create-progress-head"><span>{step}…</span><span>{Math.round(f * 100)}%</span></div>
      <div className="make-bar" style={{ marginTop: 0 }}><div style={{ width: `${Math.max(3, f * 100)}%` }} /></div>
    </div>
  );
}

