import { NextResponse, after } from "next/server";
import { z } from "zod";
import { insertLead } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { DAILY_AUTO_PACKS, autoPacksToday, createProspect, makePack } from "@/lib/prospects";
import { LIMITS, clientIp, limited, noteAttempt } from "@/lib/security";

// A free-post pack takes a minute or two to make, after the reply has gone.
export const maxDuration = 300;

// Sign-ups from the Buzzbite website. Public: no session needed (see middleware).
const ORIGINS = new Set(["https://buzzbite.io", "https://www.buzzbite.io"]);
const allowed = (o: string | null) => !!o && (ORIGINS.has(o) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(o) || /^http:\/\/localhost(:\d+)?$/.test(o));
const cors = (o: string | null) => ({
  "Access-Control-Allow-Origin": allowed(o) ? o! : "https://buzzbite.io",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  Vary: "Origin",
});

const s = (max: number) => z.string().trim().max(max).default("");
const Body = z.object({
  kind: z.enum(["waitlist", "campaign", "creator", "contact"]),
  email: z.email().max(200),
  name: s(120), company: s(160), handle: s(120), message: s(3000), source: s(200),
  website: z.string().max(200).optional(), // honeypot: people never fill it in
});

export function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: cors(req.headers.get("origin")) });
}

export async function POST(req: Request) {
  const headers = cors(req.headers.get("origin"));
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check your email address and try again." }, { status: 400, headers });
  const { website, ...lead } = parsed.data;
  if (website) return NextResponse.json({ ok: true }, { headers }); // a bot: pretend it worked
  if (lead.kind === "contact" && lead.message.length < 5) return NextResponse.json({ error: "Tell us a little about what you need." }, { status: 400, headers });
  const ipKey = `lead:ip:${await clientIp()}`;
  if (await limited([[ipKey, LIMITS.leadIp]])) return NextResponse.json({ error: "Too many sign-ups from here. Try again later." }, { status: 429, headers });
  await noteAttempt(ipKey);
  let leadId: string;
  try {
    leadId = await insertLead(lead);
  } catch (e) {
    console.error("lead insert failed", e);
    return NextResponse.json({ error: "Something went wrong. Try again in a moment." }, { status: 500, headers });
  }
  // A message from the contact page: send it on to the team's inbox (it is also kept with the leads).
  if (lead.kind === "contact") {
    after(async () => {
      const to = process.env.SUPPORT_EMAIL || "hello@buzzbite.io";
      const topic = lead.handle || "General";
      const lines = [`From: ${lead.name || "(no name)"} <${lead.email}>`, ...(lead.company ? [`Company: ${lead.company}`] : []), `Topic: ${topic}`, "", lead.message, "", `Reply to ${lead.email} to answer.`];
      const text = lines.join("\n");
      const ok = await sendEmail(to, `Contact: ${topic} from ${lead.name || lead.email}`.slice(0, 150), text).catch(() => false);
      if (!ok) console.error("contact: could not forward message from", lead.email);
    });
  }
  // Asked for free posts (e.g. on /accountants): start making their pack now.
  if (lead.source.endsWith("#free-posts") && lead.handle) {
    after(async () => {
      try {
        const { prospect, existed } = await createProspect({ email: lead.email, name: lead.name, company: lead.company, website: lead.handle, source: lead.source, leadId });
        if (!existed && (await autoPacksToday()) < DAILY_AUTO_PACKS) await makePack(prospect.id);
      } catch (e) {
        console.error("free posts: could not start", e);
      }
    });
  }
  return NextResponse.json({ ok: true }, { headers });
}
