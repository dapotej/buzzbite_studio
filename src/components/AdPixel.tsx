"use client";
import { useEffect } from "react";

// OpenAI's ads measurement pixel (ads in ChatGPT). It loads only when the visitor accepted marketing
// cookies on buzzbite.io (the bb_consent cookie is shared across .buzzbite.io), and it never sends
// names or emails: only that a sign-up, trial or subscription happened, with our own id to dedupe it.

const PIXEL_ID = "QjJA6yn6y2VVxHoo6uPgsL";
type Oaiq = ((...args: unknown[]) => void) & { q?: unknown[] };
declare global { interface Window { oaiq?: Oaiq } }

const consented = () => /(?:^|;\s*)bb_consent=yes/.test(document.cookie);

function ensurePixel(): Oaiq | null {
  if (!consented()) return null;
  if (!window.oaiq) {
    const q: Oaiq = (...args: unknown[]) => { q.q!.push(args); };
    q.q = [];
    window.oaiq = q;
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://bzrcdn.openai.com/sdk/oaiq.min.js";
    document.head.appendChild(s);
    q("init", { pixelId: PIXEL_ID, debug: /[?&]oaiq_debug=1/.test(location.search) });
  }
  return window.oaiq;
}

function measure(event: string, id: string) {
  const oaiq = ensurePixel();
  if (!oaiq) return;
  const key = `bb_conv_${event}_${id}`;
  try { if (localStorage.getItem(key)) return; localStorage.setItem(key, "1"); } catch {}
  oaiq("measure", event, { type: "customer_action" }, { event_id: `${event}-${id}` });
}

/** In the root layout: loads the pixel for consenting visitors and sends conversions the server queued in the bb_conv cookie. */
export function AdPixel() {
  useEffect(() => {
    const m = document.cookie.match(/(?:^|;\s*)bb_conv=([^;]+)/);
    if (m) {
      document.cookie = "bb_conv=; Max-Age=0; Path=/";
      const [events, id] = decodeURIComponent(m[1]).split("|");
      for (const e of events.split(",")) if (e && id) measure(e, id);
    } else ensurePixel();
  }, []);
  return null;
}

/** Sends one conversion when rendered (e.g. on the page you return to after paying). */
export function AdConversion({ event, id }: { event: string; id: string }) {
  useEffect(() => { measure(event, id); }, [event, id]);
  return null;
}
