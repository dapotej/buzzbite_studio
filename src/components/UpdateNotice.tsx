"use client";
import { useEffect, useState } from "react";

const LOADED = process.env.BUZZBITE_BUILD ?? "";
const EVERY = 5 * 60_000;

/**
 * A tab left open across an update keeps drawing posts with the old code. When the live build is newer,
 * offer a refresh (never forced: they may be typing).
 */
export function UpdateNotice() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!LOADED || LOADED.startsWith("dev-")) return;
    let last = 0;
    const check = async () => {
      if (Date.now() - last < 60_000 || document.visibilityState !== "visible") return;
      last = Date.now();
      try {
        const res = await fetch("/api/public/version", { cache: "no-store" });
        const { build } = (await res.json()) as { build?: string };
        if (build && build !== LOADED) setStale(true);
      } catch { /* offline: try later */ }
    };
    const t = setInterval(check, EVERY);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    check();
    return () => { clearInterval(t); window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check); };
  }, []);
  if (!stale) return null;
  return (
    <div className="update-notice" role="status">
      <span>Buzzbite has been updated.</span>
      <button className="btn btn-sm btn-ink" type="button" onClick={() => window.location.reload()}>Refresh</button>
      <button className="linklike small" type="button" onClick={() => setStale(false)}>Later</button>
    </div>
  );
}
