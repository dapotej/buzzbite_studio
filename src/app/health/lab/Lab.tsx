"use client";
import { useEffect, useState } from "react";
import type { LabRun } from "@/lib/lab";

export function Lab({ initial }: { initial: LabRun[] }) {
  const [runs, setRuns] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const models = runs.find((r) => r.kind === "models")?.state;
  const usable = (models?.models ?? []).filter((m) => m.exists && m.image && m.audio);
  const [picked, setPicked] = useState<string[]>([]);
  const test = runs.find((r) => r.kind === "test");

  async function call(body: unknown, key: string) {
    setBusy(key); setError("");
    const res = await fetch("/api/admin/lab", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setError(data.error ?? "Something went wrong.");
    setRuns(data.runs);
  }

  // While the latest test is running, move it on every 8 seconds.
  useEffect(() => {
    if (!test || test.state.stage === "done") return;
    const t = setTimeout(() => void call({ action: "advance", id: test.id }, "advance"), 8000);
    return () => clearTimeout(t);
  }, [test]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="stack">
      <section className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>1. Which models exist</h2>
          <button className="btn" type="button" onClick={() => call({ action: "models" }, "models")} disabled={busy !== null}>{busy === "models" ? "Checking… (up to a minute)" : models ? "Check again" : "Check models"}</button>
        </div>
        {models?.searchNote && <p className="small muted">{models.searchNote}</p>}
        {models?.models && (
          <table className="health"><thead><tr><th>Use</th><th>Model</th><th>Photo field</th><th>Audio field</th><th>Price</th><th>Other fields</th></tr></thead><tbody>
            {models.models.filter((m) => m.exists).map((m) => (
              <tr key={m.id}>
                <td>{m.image && m.audio ? <input type="checkbox" checked={picked.includes(m.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, m.id].slice(0, 6) : picked.filter((x) => x !== m.id))} /> : "–"}</td>
                <td><b>{m.title ?? m.id}</b><br /><span className="small muted">{m.id}</span>{m.note && <><br /><span className="small">{m.note}</span></>}</td>
                <td>{m.image ?? "–"}</td><td>{m.audio ?? "–"}</td><td>{m.price ?? "not listed"}</td>
                <td className="small">{m.fields.filter((f) => f !== m.image && f !== m.audio).join(", ")}</td>
              </tr>
            ))}
          </tbody></table>
        )}
        {models?.models && <p className="small muted">Not found on fal: {models.models.filter((m) => !m.exists).map((m) => m.id).join(", ") || "none"}.</p>}
      </section>

      <section className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>2. Run the test</h2>
          <button className="btn btn-ink" type="button" onClick={() => call({ action: "test", picked }, "test")} disabled={busy !== null || !picked.length || (test && test.state.stage !== "done")}>{busy === "test" ? "Starting…" : `Run ${picked.length || ""} model${picked.length === 1 ? "" : "s"}`}</button>
        </div>
        <p className="small muted">{usable.length ? "Tick up to 6 models above. One photo and one 15-second voice line go through each; each model is charged by fal." : "Check models first."}</p>
        {test && (
          <div className="stack">
            <p className="small">Started {new Date(test.created_at).toLocaleString("en-GB")} · {test.state.stage === "assets" ? "making the photo and voice…" : test.state.stage === "videos" ? "models are working (1–10 minutes). Keep this page open: it collects the videos as they finish." : "finished"}</p>
            <div className="row" style={{ gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
              {test.state.image?.url && <img src={test.state.image.url} alt="Presenter" style={{ width: 160, borderRadius: 10 }} />}
              {test.state.voice?.url && <audio controls src={test.state.voice.url} />}
              {(test.state.image?.error || test.state.voice?.error) && <p className="error">{test.state.image?.error ?? test.state.voice?.error}</p>}
            </div>
            <div className="labgrid">
              {(test.state.jobs ?? []).map((j) => (
                <div key={j.model} className="card stack" style={{ gap: 6 }}>
                  <strong style={{ fontSize: 14 }}>{j.model}</strong>
                  <span className="small muted">{j.state === "queued" ? "Working…" : j.state === "done" ? `Done in ${j.seconds}s` : "Failed"}{j.price ? ` · ${j.price}` : ""}</span>
                  {j.url && <video src={j.url} controls playsInline style={{ width: "100%", borderRadius: 10, background: "#000" }} />}
                  {j.error && <p className="error small">{j.error}</p>}
                  {j.state === "failed" && <button type="button" className="btn btn-ghost" onClick={() => call({ action: "retry", id: test.id, model: j.model }, `retry-${j.model}`)} disabled={busy !== null}>{busy === `retry-${j.model}` ? "Starting…" : "Try again"}</button>}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
