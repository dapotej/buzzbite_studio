"use client";
import { useState } from "react";

/**
 * "Improve with AI" under a Brand kit text box. Works on the (uncontrolled) textarea by id, so the
 * result is saved with the rest of the form. Undo puts back what was there.
 */
export function ImproveField({ brandId, field }: { brandId: string; field: string }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState("");
  const [before, setBefore] = useState<string | null>(null);
  const [error, setError] = useState("");
  const box = () => document.getElementById(field) as HTMLTextAreaElement | null;

  async function improve() {
    const el = box();
    if (!el) return;
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/brands/${brandId}/improve`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ field, text: el.value, direction }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.text) throw new Error(data.error ?? "Couldn't improve it. Try again.");
      setBefore(el.value);
      el.value = data.text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      setOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  function undo() {
    const el = box();
    if (el && before !== null) { el.value = before; el.dispatchEvent(new Event("input", { bubbles: true })); }
    setBefore(null);
  }

  return (
    <div className="improve">
      {open ? (
        <div className="improve-row">
          <input type="text" value={direction} onChange={(e) => setDirection(e.target.value)} maxLength={300} autoFocus
            placeholder="Optional: how should it change? e.g. more fun and upbeat" aria-label="How should it change?"
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void improve(); } }} />
          <button type="button" className="btn btn-sm" onClick={improve} disabled={busy}>{busy ? "Improving…" : "Improve"}</button>
          <button type="button" className="linkbtn" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
        </div>
      ) : (
        <div className="improve-row">
          <button type="button" className="improve-btn" onClick={() => setOpen(true)}>
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 3v4 M17 5h4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></svg>
            Improve with AI
          </button>
          {before !== null && <><span className="small muted">Improved. Save to keep it.</span><button type="button" className="linkbtn" onClick={undo}>Undo</button></>}
        </div>
      )}
      {error && <p className="error small" role="alert" style={{ margin: 0 }}>{error}</p>}
    </div>
  );
}
