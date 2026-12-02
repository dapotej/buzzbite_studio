"use client";
import { useState } from "react";

type Report = { files: number; bytes: number; remove: { files: number; bytes: number; lab: number; posted: number; unused: number }; deleted?: number; error?: string };
const mb = (b: number) => `${(b / 1e6).toFixed(0)} MB`;

/** Shows Blob storage use and deletes files nothing needs: lab tests, files already posted, unused copies. */
export function StorageClean() {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  async function run(apply: boolean) {
    setBusy(true); setError("");
    const res = await fetch("/api/admin/storage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ apply }) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Could not check storage.");
    setReport(body);
  }
  return (
    <div className="stack">
      {report && (
        <p>
          {report.files} files, {mb(report.bytes)} of 1,000 MB on the free plan.{" "}
          {report.deleted === undefined
            ? <>Can remove {report.remove.files} files ({mb(report.remove.bytes)}): {report.remove.lab} model-lab tests, {report.remove.posted} files of posts already posted, {report.remove.unused} files nothing uses.</>
            : <>Removed {report.deleted} files ({mb(report.remove.bytes)}).</>}
          {report.error && <span className="error"> Stopped early: {report.error}</span>}
        </p>
      )}
      {error && <p className="error" role="status">{error}</p>}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-ghost" onClick={() => run(false)} disabled={busy}>{busy ? "Checking…" : "Check storage"}</button>
        {report && report.deleted === undefined && report.remove.files > 0 && (
          <button type="button" className="btn" onClick={() => run(true)} disabled={busy}>Remove {report.remove.files} files</button>
        )}
      </div>
    </div>
  );
}
