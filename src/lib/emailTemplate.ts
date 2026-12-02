// The branded email template (matches buzzbite.io): every email Buzzbite sends uses it.

// Brand (matches buzzbite.io): near-black ink, purple, violet, lime buttons, lilac-white paper.
const INK = "#0C0A14";
const TEXT = "#17122A";
const MID = "#4A4366";
const DIM = "#8E84AE";
const PURPLE = "#5B26CF";
const VIOLET = "#A88BF0";
const LIME = "#D6FF4F";
const LILAC = "#DED4F5";
const PAPER = "#F7F5FF";
const LINE = "#E4DEF5";
const WORDMARK = "https://buzzbite.io/assets/wordmark-white.png?v=2";
const DISPLAY = "'Bricolage Grotesque','Arial Black',Helvetica,Arial,sans-serif";
const BODY = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type Email = {
  subject: string; preheader: string;
  /** Small pill above the headline, e.g. "Welcome". */
  kicker: string;
  /** The headline; `accent` is its second part, shown in violet (as on the website). */
  heading: string; accent?: string;
  paras: string[];
  /** A checklist (e.g. what a plan includes). */
  checks?: string[];
  /** Numbered steps, each with a bold title. */
  steps?: { title: string; text: string }[];
  /** One standout fact: a date, a code, a plan. */
  highlight?: { label: string; value: string };
  button?: { label: string; url: string };
  /** A list of updates, each a small card (the daily digest). */
  updates?: { title: string; body?: string; link?: string; tone?: "good" | "bad" | "neutral" }[];
  after?: string[];
  nudge?: boolean;
};

// ---------- template ----------
/** Bold markup in copy: **text**. Everything else is escaped. */
const md = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, `<strong style="color:${TEXT};font-weight:700">$1</strong>`);

export function renderEmail(e: Email, unsubscribeUrl?: string): { html: string; text: string } {
  const p = (s: string) => `<p style="margin:0 0 16px;font-family:${BODY};font-size:16px;line-height:1.6;color:${MID}">${md(s)}</p>`;
  const steps = e.steps?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px">${e.steps.map((st, i) => `
        <tr><td valign="top" width="44" style="padding:0 0 14px">
          <div style="width:32px;height:32px;border-radius:16px;background:${LILAC};color:${PURPLE};font-family:${DISPLAY};font-weight:800;font-size:16px;line-height:32px;text-align:center">${i + 1}</div>
        </td><td valign="top" style="padding:4px 0 14px;font-family:${BODY};font-size:16px;line-height:1.55;color:${MID}">
          <strong style="color:${TEXT}">${esc(st.title)}</strong>${st.text ? `<br>${md(st.text)}` : ""}
        </td></tr>`).join("")}</table>`
    : "";
  const checks = e.checks?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px">${e.checks.map((c) => `
        <tr><td valign="top" width="36" style="padding:0 0 10px"><div style="width:24px;height:24px;border-radius:12px;background:${LIME};color:${INK};font-family:${BODY};font-weight:700;font-size:13px;line-height:24px;text-align:center">&#10003;</div></td>
        <td valign="top" style="padding:2px 0 10px;font-family:${BODY};font-size:16px;line-height:1.5;color:${TEXT};font-weight:600">${esc(c)}</td></tr>`).join("")}</table>`
    : "";
  const highlight = e.highlight
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px"><tr><td style="background:${PAPER};border:1px solid ${LINE};border-radius:14px;padding:16px 18px">
        <div style="font-family:${BODY};font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${DIM};font-weight:600">${esc(e.highlight.label)}</div>
        <div style="font-family:${DISPLAY};font-size:24px;font-weight:800;color:${PURPLE};margin-top:4px;letter-spacing:-.01em">${esc(e.highlight.value)}</div>
      </td></tr></table>`
    : "";
  const updates = e.updates?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px">${e.updates.map((u) => `
        <tr><td style="padding:0 0 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
          <td width="4" style="background:${u.tone === "bad" ? "#FF4D6D" : u.tone === "good" ? LIME : LILAC};border-radius:4px 0 0 4px"></td>
          <td style="background:${PAPER};border:1px solid ${LINE};border-left:0;border-radius:0 12px 12px 0;padding:12px 16px;font-family:${BODY}">
            <div style="font-size:15px;font-weight:700;color:${TEXT};line-height:1.4">${esc(u.title)}</div>
            ${u.body ? `<div style="font-size:14px;color:${MID};line-height:1.5;margin-top:3px">${md(u.body)}</div>` : ""}
            ${u.link ? `<a href="${esc(u.link)}" style="display:inline-block;margin-top:8px;font-size:14px;font-weight:700;color:${PURPLE};text-decoration:none">Open &rarr;</a>` : ""}
          </td></tr></table></td></tr>`).join("")}</table>`
    : "";
  const button = e.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 24px"><tr><td style="border-radius:999px;background:${LIME}">
        <a href="${esc(e.button.url)}" style="display:inline-block;padding:15px 28px;font-family:${BODY};font-size:16px;font-weight:700;color:${INK};text-decoration:none;border-radius:999px">${esc(e.button.label)} &rarr;</a>
      </td></tr></table>`
    : "";
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,800&family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<title>${esc(e.subject)}</title></head>
<body style="margin:0;padding:0;background:${PAPER}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;color:${PAPER}">${esc(e.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER}"><tr><td align="center" style="padding:24px 12px 32px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
    <tr><td style="background:${INK};border-radius:22px 22px 0 0;padding:28px 30px 34px">
      <img src="${WORDMARK}" width="132" alt="Buzzbite" style="display:block;height:auto;border:0;margin:0 0 30px">
      <span style="display:inline-block;border:1px solid #3A2C66;border-radius:999px;padding:5px 12px;font-family:${BODY};font-size:13px;font-weight:600;color:#ffffff">
        <span style="display:inline-block;width:7px;height:7px;border-radius:4px;background:${LIME};margin-right:7px;vertical-align:1px"></span>${esc(e.kicker)}</span>
      <h1 style="margin:18px 0 0;font-family:${DISPLAY};font-size:34px;line-height:1.05;letter-spacing:-.03em;font-weight:800;color:#ffffff">${esc(e.heading)}${e.accent ? ` <span style="color:${VIOLET}">${esc(e.accent)}</span>` : ""}</h1>
    </td></tr>
    <tr><td style="background:#ffffff;border-radius:0 0 22px 22px;padding:30px 30px 26px;border:1px solid ${LINE};border-top:0">
      ${e.paras.map(p).join("")}${updates}${checks}${steps}${highlight}${button}${(e.after ?? []).map(p).join("")}
      <p style="margin:6px 0 0;font-family:${BODY};font-size:16px;line-height:1.6;color:${TEXT};font-weight:600">The Buzzbite team</p>
    </td></tr>
    <tr><td style="padding:20px 8px 0;font-family:${BODY};font-size:12px;line-height:1.7;color:${DIM}">
      <strong style="color:${MID}">Buzzbite</strong> · Your social media. Taken care of. · <a href="https://buzzbite.io" style="color:${PURPLE};text-decoration:none">buzzbite.io</a><br>
      Questions? Just reply to this email.${unsubscribeUrl ? ` · <a href="${esc(unsubscribeUrl)}" style="color:${DIM}">Unsubscribe from tips and reminders</a>` : ""}
    </td></tr>
  </table>
</td></tr></table></body></html>`;
  const plain = (x: string) => x.replace(/\*\*(.+?)\*\*/g, "$1");
  const text = [`${e.heading}${e.accent ? ` ${e.accent}` : ""}`, "", ...e.paras.map(plain).flatMap((x) => [x, ""]),
    ...(e.steps ?? []).flatMap((st, i) => [`${i + 1}. ${st.title}${st.text ? `: ${plain(st.text)}` : ""}`, ""]),
    ...(e.updates ?? []).flatMap((u) => [`- ${u.title}${u.body ? `: ${plain(u.body)}` : ""}${u.link ? ` (${u.link})` : ""}`]), ...(e.updates?.length ? [""] : []),
    ...(e.checks ?? []).map((c) => `- ${c}`), ...(e.checks?.length ? [""] : []),
    ...(e.highlight ? [`${e.highlight.label}: ${e.highlight.value}`, ""] : []),
    ...(e.button ? [`${e.button.label}: ${e.button.url}`, ""] : []), ...(e.after ?? []).map(plain).flatMap((x) => [x, ""]),
    "The Buzzbite team", "", "Buzzbite · https://buzzbite.io", ...(unsubscribeUrl ? [`Unsubscribe from tips and reminders: ${unsubscribeUrl}`] : [])].join("\n");
  return { html, text };
}
