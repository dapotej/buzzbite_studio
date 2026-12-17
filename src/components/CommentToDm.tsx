"use client";
import { useEffect, useState } from "react";
import { DM_BUTTON_MAX, cleanKeyword, type DmOffer, type Post } from "@/lib/types";

type Draft = Omit<DmOffer, "automationId" | "error">;

/** A first offer to edit: the slides as a PDF for carousels, else the brand's website. */
function starter(post: Post, website: string): Draft {
  const pdf = post.spec.template === "carousel";
  return {
    on: true,
    keyword: pdf ? "GUIDE" : "INFO",
    freebie: pdf ? "pdf" : "link",
    link: website,
    message: pdf
      ? "Hi {{first_name}}! Here's the full guide as a PDF to keep. Any questions, just reply here."
      : "Hi {{first_name}}! Here's the link I promised. Any questions, just reply here.",
    button: pdf ? "Get the PDF" : "Open the link",
    reply: "Sent! Check your DMs 📩",
  };
}

/** The line that tells Instagram followers what to comment. */
export const dmCallToAction = (d: Pick<DmOffer, "keyword" | "freebie">) =>
  `Comment ${d.keyword} and I'll send you ${d.freebie === "pdf" ? "the full guide as a PDF" : "the link"} 📩`;

/** Adds the call to action above the caption's closing hashtags. */
export function withCallToAction(caption: string, line: string): string {
  const lines = caption.trimEnd().split("\n");
  let i = lines.length;
  while (i > 0 && /^\s*(#\S+\s*)+$/.test(lines[i - 1])) i--;
  while (i > 0 && !lines[i - 1].trim()) i--;
  const head = lines.slice(0, i).join("\n").trimEnd();
  const tags = lines.slice(i).join("\n").trim();
  return [head, line, tags].filter(Boolean).join("\n\n");
}

/**
 * Comment-to-DM on Instagram: people comment a word under the post and get a DM with something
 * useful (the slides as a PDF, or a link). Zernio runs it once the post is scheduled.
 */
export function CommentToDm({ post: p, website, disabled, onSave, onCaption }: {
  post: Post; website: string; disabled: boolean;
  onSave: (dm: Draft | null) => Promise<Post>;
  onCaption: (caption: string) => Promise<void>;
}) {
  const saved = p.publishing.dm ?? null;
  const [d, setD] = useState<Draft | null>(saved);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setD(p.publishing.dm ?? null); setOpen(false); setNote(null); }, [p.id, p.publishing.dm]);

  const pdfOk = p.spec.template === "carousel";
  const set = (patch: Partial<Draft>) => setD((x) => (x ? { ...x, ...patch } : x));
  const dirty = JSON.stringify(d) !== JSON.stringify(saved ? { on: saved.on, keyword: saved.keyword, freebie: saved.freebie, link: saved.link, message: saved.message, button: saved.button, reply: saved.reply } : null);
  const mentions = (k: string) => new RegExp(`\\b${k}\\b`, "i").test(p.instagram);

  async function save(next: Draft | null, msg: string) {
    setBusy(true); setNote(null);
    try {
      const after = await onSave(next);
      const dm = after.publishing.dm;
      setNote(dm?.error ?? msg);
      if (next) setOpen(false);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }
  async function add() {
    const first = starter(p, website);
    setD(first);
    setOpen(true);
  }
  async function addLine(x: Draft) {
    setBusy(true);
    try { await onCaption(withCallToAction(p.instagram, dmCallToAction(x))); setNote("Added to the Instagram caption."); } catch { setNote("Could not change the caption."); } finally { setBusy(false); }
  }

  const status = !saved ? null
    : !saved.on ? "Off for this post."
    : saved.error ? saved.error
    : saved.automationId ? `On: people who comment ${saved.keyword} get your DM${p.publishing.state === "published" ? "." : " once the post is live."}`
    : p.status === "approved" ? "Sets itself up when the post is scheduled."
    : "Sets itself up when you approve the post.";

  return (
    <section className="rv-sec dm-card" aria-label="Comment-to-DM">
      <div className="row" style={{ gap: 8, alignItems: "baseline" }}>
        <h3 className="rv-label">Comment-to-DM</h3>
        <span className="spacer" />
        {saved && !open && (
          <label className="dm-switch small">
            <input type="checkbox" checked={saved.on} disabled={disabled || busy}
              onChange={(e) => save({ ...(d ?? saved), on: e.target.checked }, e.target.checked ? "Comment-to-DM is on." : "Comment-to-DM is off. Remove the \"Comment …\" line from the caption too.")} />
            {saved.on ? "On" : "Off"}
          </label>
        )}
      </div>

      {!saved && !open && (
        <div className="dm-empty">
          <p className="small muted">Turn comments into leads: people comment a word under this post on Instagram and get a DM from you with {pdfOk ? "the slides as a PDF" : "a link"}.</p>
          <button className="btn btn-sm" type="button" disabled={disabled || busy} onClick={add}>Add comment-to-DM</button>
        </div>
      )}

      {saved && !open && (
        <div className="dm-summary">
          <p className="small"><b>Comment {saved.keyword}</b> → DM with {saved.freebie === "pdf" ? "the slides as a PDF" : <span className="dm-link">{saved.link.replace(/^https?:\/\//, "")}</span>}</p>
          {status && <p className={`small ${saved.error ? "dm-error" : "muted"}`}>{status}</p>}
          {saved.on && !mentions(saved.keyword) && (
            <p className="small dm-warn">The Instagram caption doesn&rsquo;t ask people to comment {saved.keyword}.{" "}
              <button className="linklike" type="button" disabled={disabled || busy} onClick={() => addLine(saved)}>Add the line</button>
            </p>
          )}
          <button className="btn btn-ghost btn-sm" type="button" disabled={disabled || busy} onClick={() => { setD(saved); setOpen(true); }}>Edit</button>
        </div>
      )}

      {open && d && (
        <form className="dm-form" onSubmit={async (e) => {
          e.preventDefault();
          const k = cleanKeyword(d.keyword);
          await save({ ...d, keyword: k }, "Comment-to-DM saved.");
          if (!mentions(k)) await addLine({ ...d, keyword: k });
        }}>
          <label>
            <span className="small">Word people comment</span>
            <input value={d.keyword} maxLength={20} onChange={(e) => set({ keyword: e.target.value.toUpperCase().replace(/\s/g, "") })} placeholder="GUIDE" required />
          </label>
          <label>
            <span className="small">The DM they get <span className="muted">({"{{first_name}}"} becomes their name)</span></span>
            <textarea rows={3} maxLength={600} value={d.message} onChange={(e) => set({ message: e.target.value })} required />
          </label>
          {pdfOk && (
            <span className="seg" role="group" aria-label="What the DM sends">
              <button type="button" aria-pressed={d.freebie === "pdf"} onClick={() => set({ freebie: "pdf", button: d.button === "Open the link" ? "Get the PDF" : d.button })}>The slides as a PDF</button>
              <button type="button" aria-pressed={d.freebie === "link"} onClick={() => set({ freebie: "link", button: d.button === "Get the PDF" ? "Open the link" : d.button })}>A link</button>
            </span>
          )}
          {d.freebie === "link" && (
            <label>
              <span className="small">Link</span>
              <input type="url" value={d.link} onChange={(e) => set({ link: e.target.value })} placeholder="https://" required />
            </label>
          )}
          <div className="dm-two">
            <label>
              <span className="small">Button</span>
              <input value={d.button} maxLength={DM_BUTTON_MAX} onChange={(e) => set({ button: e.target.value })} required />
            </label>
            <label>
              <span className="small">Public reply</span>
              <input value={d.reply} maxLength={200} onChange={(e) => set({ reply: e.target.value })} placeholder="Sent! Check your DMs" />
            </label>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-ok btn-sm" type="submit" disabled={disabled || busy || (!dirty && !!saved)}>{busy ? "Saving…" : "Save"}</button>
            <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => { setD(saved); setOpen(false); }}>Cancel</button>
            <span className="spacer" />
            {saved && <button className="linklike small" type="button" disabled={busy} onClick={() => save(null, "Comment-to-DM removed. Remove the \"Comment …\" line from the caption too.")}>Remove</button>}
          </div>
        </form>
      )}
      {note && <p className="small notice" role="status">{note}</p>}
    </section>
  );
}
