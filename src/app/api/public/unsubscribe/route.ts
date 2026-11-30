import { neon } from "@neondatabase/serverless";
import { validUnsubscribe } from "@/lib/lifecycle";

/** One-click unsubscribe from tips and reminders (account and billing emails still send). */
async function unsubscribe(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const u = url.searchParams.get("u") ?? "";
  const t = url.searchParams.get("t") ?? "";
  const ok = validUnsubscribe(u, t);
  if (ok) await neon(process.env.DATABASE_URL!)`update users set emails_off = true where id = ${u}`;
  const body = ok
    ? "<h1>You're unsubscribed</h1><p>You won't get tips and reminders from Buzzbite any more. We'll still email you about your account and billing.</p>"
    : "<h1>That link didn't work</h1><p>Reply to any Buzzbite email and we'll unsubscribe you by hand.</p>";
  return new Response(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Buzzbite</title></head>
<body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:480px;margin:60px auto;padding:0 20px;color:#15171C;line-height:1.5">${body}<p><a href="https://buzzbite.io" style="color:#5B26CF">buzzbite.io</a></p></body></html>`,
    { status: ok ? 200 : 400, headers: { "content-type": "text/html; charset=utf-8" } });
}

export const GET = unsubscribe;
export const POST = unsubscribe; // mail apps' one-click unsubscribe
