"use client";
import { useState } from "react";

type Report = { files: number; bytes: number; blob: { files: number; bytes: number }; remove: { files: number; bytes: number; lab: number; posted: number; unused: number }; deleted?: number; error?: string };
type Move = { copied: number; left: number; failed: string[]; switched: boolean };
const mb = (b: number) => `${(b / 1e6).toFixed(0)} MB`;

async function call<T>(body: object): Promise<T> {
  const res = await fetch("/api/admin/storage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error ?? "Storage request failed.");
  return out as T;
}

/** Storage use and clean-up, plus checking Cloudflare R2 and moving old Vercel Blob files to it. */
export function StorageClean({ r2 }: { r2: boolean }) {
  const [busy, setBusy] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState("");
  async function run<T>(label: string, fn: () => Promise<T>) {
    setBusy(label); setError("");
    try { return await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); }
  }
  const test = () => run("Testing…", async () => {
    const r = await call<{ ok: boolean; steps: string[] }>({ action: "test" });
    setLines([r.ok ? "R2 works." : "R2 is not working yet.", ...r.steps]);
  });
  const move = () => run("Moving…", async () => {
    let total = 0;
    for (let round = 1; round <= 20; round++) {
      const m = await call<Move>({ action: "move" });
      total += m.copied;
      setLines([`Copied ${total} files to R2${m.left ? `, ${m.left} to go…` : "."}`, ...m.failed.slice(0, 5)]);
      if (m.switched) { setLines([`Copied ${total} files to R2. The app now uses the R2 copies. The old Vercel copies are removed by the next clean-up.`]); return; }
      if (m.failed.length && m.left === m.failed.length) { setLines([`Copied ${total} files, ${m.failed.length} failed:`, ...m.failed.slice(0, 5)]); return; }
    }
  });
  const rebook = () => run("Re-sending…", async () => {
    const r = await call<{ rebooked: number; problems: string[] }>({ action: "rebook" });
    setLines([`Re-sent ${r.rebooked} scheduled posts to Zernio with their current files.`, ...(r.problems.length ? [`${r.problems.length} need a look:`, ...r.problems] : [])]);
  });
  const check = (apply: boolean) => run(apply ? "Removing…" : "Checking…", async () => setReport(await call<Report>({ action: "check", apply })));
  return (
    <div className="stack">
      {report && (
        <p>
          {report.files} files, {mb(report.bytes)} in all; {report.blob.files} files ({mb(report.blob.bytes)} of the free 1,000 MB) still on Vercel Blob.{" "}
          {report.deleted === undefined
            ? <>Can remove {report.remove.files} files ({mb(report.remove.bytes)}): {report.remove.lab} test files, {report.remove.posted} files of posts already posted, {report.remove.unused} files nothing uses.</>
            : <>Removed {report.deleted} files ({mb(report.remove.bytes)}).</>}
          {report.error && <span className="error"> Stopped early: {report.error}</span>}
        </p>
      )}
      {lines.length > 0 && <ul className="adm-sub" style={{ margin: 0 }}>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
      {error && <p className="error" role="status">{error}</p>}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {r2 && <button type="button" className="btn btn-ghost" onClick={test} disabled={!!busy}>{busy === "Testing…" ? busy : "Test R2"}</button>}
        {r2 && <button type="button" className="btn btn-ghost" onClick={move} disabled={!!busy}>{busy === "Moving…" ? busy : "Move old files to R2"}</button>}
        <button type="button" className="btn btn-ghost" onClick={rebook} disabled={!!busy}>{busy === "Re-sending…" ? busy : "Re-send scheduled posts"}</button>
        <button type="button" className="btn btn-ghost" onClick={() => check(false)} disabled={!!busy}>{busy === "Checking…" ? busy : "Check storage"}</button>
        {report && report.deleted === undefined && report.remove.files > 0 && (
          <button type="button" className="btn" onClick={() => check(true)} disabled={!!busy}>{busy === "Removing…" ? busy : `Remove ${report.remove.files} files`}</button>
        )}
      </div>
    </div>
  );
}
