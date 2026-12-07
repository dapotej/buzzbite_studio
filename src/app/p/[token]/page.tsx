import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { PackPost } from "@/components/PackPost";
import { getSession } from "@/lib/accounts";
import { getProspectByToken, loadPack } from "@/lib/prospects";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your free posts · Buzzbite", robots: { index: false, follow: false } };

function Frame({ children, cta }: { children: React.ReactNode; cta?: string }) {
  return (
    <div className="pack">
      <header className="pack-bar">
        <a href="https://buzzbite.io" aria-label="Buzzbite"><img src="/brand/wordmark-white.png?v=2" alt="Buzzbite" width={124} height={25} /></a>
        {cta && <Link className="btn pack-btn" href={cta}>Schedule these posts free</Link>}
      </header>
      <main className="pack-main" id="main">{children}</main>
    </div>
  );
}

/** A free-post pack: 3 sample posts made from a business's website, behind a private link. */
export default async function PackPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Visits by Buzzbite itself (checking the page) don't count as the prospect opening it.
  const internal = (await getSession().catch(() => null))?.workspace.plan === "internal";
  const pack = await loadPack(token, { countView: !internal });
  if (!pack) {
    const p = await getProspectByToken(token);
    if (!p) notFound();
    return (
      <Frame>
        <section className="pack-hero">
          {p.status === "claimed" ? (
            <><h1>These posts are in your Buzzbite account.</h1><p className="pack-lede">Sign in to approve them and plan the rest of the month.</p><Link className="btn btn-ink" href="/login">Sign in</Link></>
          ) : (
            <><h1>Your posts are still being made.</h1><p className="pack-lede">We&rsquo;re reading your website and writing them now. We&rsquo;ll email you as soon as they&rsquo;re ready.</p></>
          )}
        </section>
      </Frame>
    );
  }
  const { prospect, brand, posts } = pack;
  const p = brand.profile;
  const claim = `/signup?claim=${encodeURIComponent(token)}`;
  const swatches = [p.colors.primary, p.colors.dark, p.colors.light, ...p.colors.supporting].filter(Boolean).slice(0, 6);
  const site = prospect.domain || p.website;
  return (
    <Frame cta={claim}>
      <section className="pack-hero">
        <p className="pack-kicker">Made for {brand.name}</p>
        <h1>Posts for {brand.name}, made from your website.</h1>
        <p className="pack-lede">This is what Buzzbite would post for you every week, explainer videos included: in your colours and your voice, written for your clients. Nobody at {brand.name} had to write a word.</p>
      </section>

      <section className="pack-kit" aria-label="What we learned from your website">
        <div>
          <span className="pack-label">From {site}</span>
          {brand.logo_on_light ? <img className="pack-logo" src={brand.logo_on_light} alt={`${brand.name} logo`} /> : <strong className="pack-name">{brand.name}</strong>}
        </div>
        <div>
          <span className="pack-label">Your colours</span>
          <div className="pack-swatches">{swatches.map((c) => <span key={c} style={{ background: c }} title={c} />)}</div>
        </div>
        <div>
          <span className="pack-label">Your fonts</span>
          <span style={{ fontFamily: `"${p.fonts.display}", sans-serif`, fontWeight: 700 }}>{p.fonts.display}</span> · <span style={{ fontFamily: `"${p.fonts.body}", sans-serif` }}>{p.fonts.body}</span>
        </div>
        {p.voice.traits.length > 0 && (
          <div>
            <span className="pack-label">Your voice</span>
            <span>{p.voice.traits.slice(0, 3).join(", ")}</span>
          </div>
        )}
      </section>

      <section className="pack-posts" aria-label="Your posts">
        {posts.slice(0, 4).map((x) => (
          <PackPost key={x.id} brand={p} spec={x.spec} logoOnLight={brand.logo_on_light} logoOnDark={brand.logo_on_dark} caption={x.instagram || x.linkedin} />
        ))}
      </section>

      <section className="pack-cta">
        <div>
          <h2>Want posts like these every week?</h2>
          <p>These posts, your brand kit and everything we learned from {site} come with you. Approve them, connect LinkedIn, Instagram or TikTok, and they go out on their own. Then Buzzbite plans the rest of your month.</p>
        </div>
        <div className="pack-cta-go">
          <Link className="btn pack-btn" href={claim}>Schedule these posts free</Link>
          <span>14-day free trial · no card needed</span>
        </div>
      </section>
      <p className="pack-foot">Made by Buzzbite from the public pages of {site}. Something not quite right? Reply to the email we sent you.</p>
    </Frame>
  );
}
