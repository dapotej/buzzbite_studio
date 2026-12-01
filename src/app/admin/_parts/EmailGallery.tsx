"use client";
import { useState } from "react";

export type GalleryItem = { key: string; name: string; when: string; group: string; subject: string; preheader: string; html: string; sent: number };

/** Every email Buzzbite sends: pick one to preview it, as a phone or desktop, and send yourself a copy. */
export function EmailGallery({ items }: { items: GalleryItem[] }) {
  const [key, setKey] = useState(items[0]?.key);
  const [width, setWidth] = useState<"phone" | "desktop">("phone");
  const [send, setSend] = useState<{ state: "idle" | "busy" | "done" | "error"; msg: string }>({ state: "idle", msg: "" });
  const cur = items.find((i) => i.key === key) ?? items[0];
  const groups = [...new Set(items.map((i) => i.group))];
  async function sendMe() {
    setSend({ state: "busy", msg: "" });
    const res = await fetch("/api/admin/test-email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ template: cur.key }) });
    const body = await res.json().catch(() => ({}));
    setSend(res.ok ? { state: "done", msg: `Sent to ${body.to}. Check it lands in the inbox, not spam.` } : { state: "error", msg: body.error ?? "Couldn't send it." });
  }
  if (!cur) return null;
  return (
    <section className="adm-panel adm-gallery">
      <nav className="adm-gallery-list" aria-label="Emails">
        {groups.map((g) => (
          <div key={g}>
            <span className="adm-group-label">{g}</span>
            {items.filter((i) => i.group === g).map((i) => (
              <button key={i.key} type="button" aria-pressed={i.key === cur.key} onClick={() => { setKey(i.key); setSend({ state: "idle", msg: "" }); }}>
                <b>{i.name}</b><span>{i.when}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="adm-gallery-view">
        <div className="adm-gallery-bar">
          <div className="adm-gallery-subject">
            <span className="adm-sub">Subject</span><b>{cur.subject}</b>
            <span className="adm-sub">Preview text: {cur.preheader}</span>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <div className="seg" role="group" aria-label="Preview size">
              <button type="button" aria-pressed={width === "phone"} onClick={() => setWidth("phone")}>Phone</button>
              <button type="button" aria-pressed={width === "desktop"} onClick={() => setWidth("desktop")}>Desktop</button>
            </div>
            <button type="button" className="btn btn-sm" onClick={sendMe} disabled={send.state === "busy"}>{send.state === "busy" ? "Sending…" : "Send me this one"}</button>
          </div>
        </div>
        {send.msg && <p className={send.state === "error" ? "error small" : "adm-note"} role="status" style={{ padding: "0 20px" }}>{send.msg}</p>}
        <div className="adm-gallery-frame">
          <iframe title={`${cur.name} email`} srcDoc={cur.html} sandbox="" style={{ width: width === "phone" ? 390 : 720 }} />
        </div>
        <p className="adm-note" style={{ padding: "0 20px 16px" }}>{cur.sent ? `Sent ${cur.sent} time${cur.sent === 1 ? "" : "s"} so far.` : "Not sent to anyone yet."} Links in the preview are switched off.</p>
      </div>
    </section>
  );
}
