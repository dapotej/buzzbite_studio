import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { PackPost } from "@/components/PackPost";
import { headers } from "next/headers";
import { getSession } from "@/lib/accounts";
import { PLANS, currencyForCountry, formatPrice, providerForCountry } from "@/lib/plans";
import { getProspectByToken, loadPack } from "@/lib/prospects";

export const dynamic = "force-dynamic";
// Room for drawing an older explainer's scenes after the page is sent (see loadPack).
export const maxDuration = 300;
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
  // The price in the visitor's currency, as on buzzbite.io: pounds in the UK, naira in Nigeria, dollars elsewhere.
  const country = (await headers()).get("x-vercel-ip-country");
  const from = formatPrice(PLANS.starter, currencyForCountry(country, providerForCountry(country)));
  const steps: [string, string, React.ReactNode][] = [
    ["Already set up", `Your brand kit from ${site} is done. No forms, no briefing calls.`, <path key="a" d="M5 12.5l4.5 4.5L19 7.5" />],
    ["Planned and written every week", "Posts like these on the topics your clients ask about, in your voice.", <><rect key="a" x="4" y="5" width="16" height="15" rx="2" /><path key="b" d="M4 10h16M9 3v4M15 3v4" /></>],
    ["You approve", "Nothing goes out without your OK. Checking a week takes about five minutes.", <path key="a" d="M7 11V7a5 5 0 0110 0v4M5 11h14v9H5z" />],
    ["It posts for you", "Published to LinkedIn and Instagram when your audience is online. TikTok too on the Growth plan.", <path key="a" d="M4 12l16-8-6 16-3-7-7-1z" />],
  ];
  return (
    <Frame cta={claim}>
      <section className="pack-hero">
        <p className="pack-kicker">Made for {brand.name}</p>
        <h1>Posts for {brand.name}, made from your website.</h1>
        <p className="pack-lede">This is what Buzzbite would post for you every week, explainer videos included: in your colours and your voice, written for your clients. Nobody at {brand.name} had to write a word.</p>
      </section>

      <div className="pack-top-cta">
        <Link className="btn pack-btn" href={claim}>Schedule these posts free</Link>
        <span>14-day free trial · no card needed</span>
      </div>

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

      <section className="pack-props" aria-labelledby="pack-next">
        <div className="pack-props-head">
          <p className="pack-kicker">How it works</p>
          <h2 id="pack-next">Your social media, handled every week</h2>
        </div>
        <ol>
          {steps.map(([t, d, icon]) => (
            <li key={t}>
              <span className="pack-props-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{icon}</svg></span>
              <strong>{t}</strong>
              <span>{d}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="pack-cta">
        <div>
          <h2>Want posts like these every week?</h2>
          <p>These posts, your brand kit and everything we learned from {site} come with you. Approve them, connect LinkedIn or Instagram, and they go out on their own. Then Buzzbite plans the rest of your month.</p>
        </div>
        <div className="pack-cta-go">
          <Link className="btn pack-btn" href={claim}>Schedule these posts free</Link>
          <span>14-day free trial · no card needed</span>
          <span>Then from {from} a month. Cancel any time.</span>
        </div>
      </section>
      <p className="pack-foot">Made by Buzzbite from the public pages of {site}. Something not quite right? Reply to the email we sent you.</p>
    </Frame>
  );
}
