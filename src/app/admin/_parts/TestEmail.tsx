"use client";
import { useState } from "react";

const SAMPLES = [["welcome", "Welcome"], ["finishSetup", "Finish set-up"], ["connectAccounts", "Connect accounts"], ["postsReady", "Posts ready"], ["firstWeek", "First week"], ["trialEndsSoon", "Trial ends in 3 days"], ["trialEnded", "Trial ended"], ["comeback", "Come back, 20% off"], ["planStarted", "Plan started"], ["planChanged", "Plan changed"], ["planCancelled", "Plan cancelled"], ["teamInvite", "Team invite"]];

/** Sends a test email to the owner, so the email set-up can be checked from here. */
export function TestEmail() {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  async function go(template?: string) {
    setState("busy");
    const res = await fetch("/api/admin/test-email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ template }) });
    const body = await res.json().catch(() => ({}));
    if (res.ok) { setState("done"); setMsg(`Sent to ${body.to}. Check your inbox (and spam).`); }
    else { setState("error"); setMsg(body.error ?? "Could not send."); }
  }
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <button type="button" className="btn" onClick={() => go()} disabled={state === "busy"}>{state === "busy" ? "Sending…" : "Send a test email"}</button>
      <select className="btn" aria-label="Send me a sample of an email" disabled={state === "busy"} value="" onChange={(e) => e.target.value && go(e.target.value)}>
        <option value="">Send me a sample of…</option>
        {SAMPLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {msg && <span className={state === "error" ? "error" : "muted"} role="status" style={{ overflowWrap: "anywhere" }}>{msg}</span>}
    </div>
  );
}
