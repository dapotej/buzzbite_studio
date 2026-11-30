"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RANGES } from "./range";

/** The date range for an admin page, kept in the address (?range=…). */
export function RangePicker({ value }: { value: string }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  return (
    <label className="adm-range">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
      <select value={value} aria-label="Date range" onChange={(e) => { const q = new URLSearchParams(params); q.set("range", e.target.value); router.push(`${path}?${q}`); }}>
        {RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </label>
  );
}
