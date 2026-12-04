import { emailConfigured } from "@/lib/email";
import { paystackReady, stripeStatusSummary } from "@/lib/payments";
import { postingConfigured } from "@/lib/zernio";
import { PageHead, Panel, day } from "../_parts/PageHead";
import { ConnectWebhooks } from "../_parts/ConnectWebhooks";
import { StripeLive } from "../_parts/StripeLive";
import { StorageClean } from "../_parts/StorageClean";
import { r2Configured } from "@/lib/files";

export const metadata = { title: "Settings" };

/** The services Buzzbite runs on, whether each is connected, and how to fix it if not. */
export default async function Settings() {
  const cards = await stripeStatusSummary();
  const services: { name: string; what: string; ok: boolean; status: string; fix?: string }[] = [
    { name: "Claude (Anthropic)", what: "Plans and writes posts", ok: !!process.env.ANTHROPIC_API_KEY, status: "Connected", fix: "Set ANTHROPIC_API_KEY in Vercel." },
    { name: "fal.ai", what: "Photos, video, voices and music", ok: !!process.env.FAL_KEY, status: process.env.VERCEL_ENV === "production" ? "Connected · finished jobs call back" : "Connected · no callbacks outside production", fix: "Set FAL_KEY in Vercel." },
    { name: "Cloudflare R2", what: "Stores photos, videos and posting files", ok: r2Configured(), status: "Connected · media.buzzbite.io", fix: "Set the R2_ settings in Vercel." },
    { name: "Unsplash", what: "Real photos for posts", ok: !!process.env.UNSPLASH_ACCESS_KEY, status: "Connected", fix: "Set UNSPLASH_ACCESS_KEY in Vercel." },
    { name: "Zernio", what: "Posting, results and ads", ok: postingConfigured(), status: "Connected", fix: "Set ZERNIO_API_KEY in Vercel." },
    { name: "Stripe", what: "Card payments (USD, GBP)", ok: cards.mode === "live" && !!cards.liveSetUpAt, status: cards.mode === "live" ? (cards.liveSetUpAt ? `Live · set up ${day(cards.liveSetUpAt)}` : "Live key, not set up yet") : cards.mode === "test" ? "Test mode" : "Off", fix: "See Card payments below." },
    { name: "Paystack", what: "Naira payments", ok: paystackReady(), status: "Live", fix: "Set PAYSTACK_SECRET_KEY and the plan codes in Vercel." },
    { name: "Email", what: "Lifecycle emails, digests and resets", ok: emailConfigured(), status: "Connected", fix: "Set ZOHO_SEND_TOKEN and EMAIL_FROM in Vercel." },
    { name: "Daily check", what: "Advances jobs, sends emails, cleans up", ok: !!process.env.CRON_SECRET, status: "Runs every morning", fix: "Set CRON_SECRET in Vercel." },
    { name: "Sign-ups", what: "New free trials", ok: process.env.SIGNUPS_OPEN === "true", status: "Open to everyone", fix: "Set SIGNUPS_OPEN=true in Vercel to open them." },
  ];
  return (
    <>
      <PageHead title="Settings" sub="The services Buzzbite runs on." />
      <Panel title="Services" flush>
        <table className="adm-table">
          <thead><tr><th>Service</th><th>Used for</th><th>Status</th></tr></thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.name}>
                <td><b>{s.name}</b></td>
                <td>{s.what}</td>
                <td><span className={`adm-pill ${s.ok ? "stage-paying" : "stage-past-due"}`}>{s.ok ? "On" : "Off"}</span> <span className="adm-sub">{s.ok ? s.status : `${s.status === "Connected" ? "" : `${s.status}. `}${s.fix ?? ""}`}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title="Media storage" sub={r2Configured() ? "New files go to Cloudflare R2 (media.buzzbite.io); older ones may still be on Vercel Blob until moved. Clean-up keeps only what posts, brands and ads still use, and runs every morning." : "Photos, videos and posting files live in Vercel Blob. Clean-up keeps only what posts, brands and ads still use. It also runs every morning."}>
        <StorageClean r2={r2Configured()} />
      </Panel>
      <StripeLive mode={cards.mode} liveSetUpAt={cards.liveSetUpAt} />
      {postingConfigured() && (
        <Panel title="Posting updates" sub="Zernio tells Buzzbite the moment a post goes out or fails. Reconnect if updates seem slow.">
          <ConnectWebhooks />
        </Panel>
      )}
    </>
  );
}
