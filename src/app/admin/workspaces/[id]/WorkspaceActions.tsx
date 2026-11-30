"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** Internal: extend a trial, or make a workspace complimentary (never billed, no limits). */
export function WorkspaceActions({ id, plan }: { id: string; plan: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  async function act(action: string, body: Record<string, unknown> = {}) {
    if (action === "complimentary" && body.on && !confirm("Make this workspace complimentary? It won't be billed and has no limits.")) return;
    setBusy(action); setMsg("");
    const res = await fetch(`/api/admin/workspaces/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...body }) });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) return setMsg(data.error ?? "That didn't work.");
    setMsg("Done."); router.refresh();
  }
  if (plan === "internal") return null;
  return (
    <section className="adm-panel"><div className="adm-panel-head"><div><h2>Actions</h2></div></div><div className="adm-panel-body">
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        {plan === "trial" && <>
          <button type="button" className="btn" disabled={!!busy} onClick={() => act("extend", { days: 7 })}>{busy === "extend" ? "Extending…" : "Extend trial 7 days"}</button>
          <button type="button" className="btn" disabled={!!busy} onClick={() => act("extend", { days: 14 })}>Extend trial 14 days</button>
        </>}
        {plan !== "free"
          ? <button type="button" className="btn" disabled={!!busy || plan !== "trial"} title={plan !== "trial" ? "Cancel their paid plan first." : undefined} onClick={() => act("complimentary", { on: true })}>Make complimentary</button>
          : <button type="button" className="btn" disabled={!!busy} onClick={() => act("complimentary", { on: false })}>End complimentary (back to a 7-day trial)</button>}
      </div>
      {msg && <p className="adm-note" role="status">{msg}</p>}
    </div></section>
  );
}
