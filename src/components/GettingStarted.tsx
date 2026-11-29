"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

export type Step = { id: string; done: boolean; title: string; why: string; href: string; action: string };

/**
 * What a new brand still needs, worked out from its data so it ticks itself off. Hidden once
 * everything is done, or when the owner closes it (remembered in this browser).
 */
export function GettingStarted({ brandId, steps, welcome }: { brandId: string; steps: Step[]; welcome: boolean }) {
  const key = `bb-getting-started-${brandId}`;
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try { setHidden(localStorage.getItem(key) === "closed"); } catch { setHidden(false); }
  }, [key]);
  const done = steps.filter((s) => s.done).length;
  if (hidden || done === steps.length) return null;
  const close = () => { try { localStorage.setItem(key, "closed"); } catch { /* not stored */ } setHidden(true); };
  return (
    <section className="card stack getting" aria-label="Getting started">
      <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
        <div>
          <strong>{welcome ? "Welcome to Buzzbite. Your first posts are on their way." : "Getting started"}</strong>
          <p className="small muted" style={{ margin: 0 }}>{done} of {steps.length} done. Each step makes your posts better or saves you time.</p>
        </div>
        <button type="button" className="linkbtn" onClick={close}>Hide</button>
      </div>
      <div className="progress"><div style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ul className="getting-list">
        {steps.map((s) => (
          <li key={s.id} className={s.done ? "is-done" : ""}>
            <span className="tick" aria-hidden="true">{s.done ? "✓" : ""}</span>
            <div><strong>{s.title}</strong><span className="small muted">{s.why}</span></div>
            {!s.done && <Link className="btn btn-ghost" href={s.href}>{s.action}</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}
