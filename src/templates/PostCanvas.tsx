import type { CSSProperties, ReactNode } from "react";
import { isOurFile } from "@/lib/fileHosts";
import { DEFAULT_LOOK, TEMPLATES, isAnimated, withMoment, type BrandProfile, type Look, type PostSpec } from "@/lib/types";

/** Length of the animated-graphic template, in seconds. Video posts use their clip's length. */
export const MOTION_SECONDS = 9;
export const POST_W = 1080;
export const POST_H = 1350;

function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
/** The brand's dark colour or white, whichever reads better on the given colour. */
export const inkOn = (hex: string, dark: string) => (luminance(hex) > 0.35 ? dark : "#FFFFFF");

/** The brand's look as classes on the post (see post.css, "Looks"). */
export function lookClasses(look: Look | undefined): string {
  const l = { ...DEFAULT_LOOK, ...(look ?? {}) };
  return `lk-type-${l.type} lk-em-${l.emphasis} lk-cn-${l.corners} lk-al-${l.align} lk-ph-${l.photo} lk-tx-${l.texture} lk-lb-${l.labels} lk-logo-${l.logo} lk-sp-${l.spacing}`;
}

/** Renders *highlighted* words as accent spans. */
function Md({ text }: { text: string }) {
  const parts = (text || "").split(/(\*[^*]+\*)/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("*") && p.endsWith("*") ? <span key={i} className="acc">{p.slice(1, -1)}</span> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

type Props = {
  brand: BrandProfile;
  spec: PostSpec;
  logoOnLight: string | null;
  logoOnDark: string | null;
  /** False for thumbnails: animations show their finished state and clips show their first frame. */
  animate?: boolean;
  /** Carousels: which slide to show (0 = cover). */
  slide?: number;
};

export function PostCanvas({ brand: brandIn, spec, logoOnLight, logoOnDark, animate = true, slide = 0 }: Props) {
  // A topical post can borrow its moment's colours; logo and fonts stay the brand's.
  const brand = withMoment(brandIn, spec);
  const { primary, dark, light } = brand.colors;
  const sup = (brand.colors.supporting ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  const s = (i: number) => (sup.length ? sup[i % sup.length] : primary);
  const vars = {
    "--p": primary, "--on-p": inkOn(primary, dark), "--dark": dark, "--light": light,
    "--s1": s(0), "--s2": s(1), "--s3": s(2), "--s4": s(3),
    "--on-s1": inkOn(s(0), dark), "--on-s2": inkOn(s(1), dark), "--on-s3": inkOn(s(2), dark), "--on-s4": inkOn(s(3), dark),
    "--display": `'${brand.fonts.display}', 'Poppins', system-ui, sans-serif`,
    "--body": `'${brand.fonts.body}', 'Inter', system-ui, sans-serif`,
  } as CSSProperties;
  const site = brand.website.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const foot = (on: "light" | "dark") => {
    const logo = on === "light" ? logoOnLight : logoOnDark;
    return (
      <div className={`bl-foot bl-foot-${on}`}>
        {logo ? <img src={logo} alt={brand.name} /> : <span className="bl-word">{brand.name}</span>}
        <span>{site}</span>
      </div>
    );
  };
  const still = animate ? "" : " bl-still";
  const lk = lookClasses(brand.look);
  // Graphic posts take their background from the brand's look; "mixed" keeps the post's own light or dark.
  // A post's own background (spec.theme) wins when it picks the brand or an accent colour.
  const surface = brand.look?.surface ?? "mixed";
  const own = spec.theme === "brand" ? "colour" : spec.theme;
  const bg: "light" | "dark" | "colour" | "accent" = surface === "mixed" || own === "colour" || own === "accent" ? own : surface;
  const bgColour = bg === "accent" ? s(0) : primary;
  const onBg: "light" | "dark" = bg === "colour" || bg === "accent" ? (inkOn(bgColour, dark) === "#FFFFFF" ? "dark" : "light") : bg;
  if (bg === "accent") Object.assign(vars, { "--bgc": bgColour, "--on-bgc": inkOn(bgColour, dark) });
  const bgClass = bg === "accent" ? "bl-colour" : `bl-${bg}`;
  const anim = isAnimated(spec) ? " bl-anim" : "";
  // One of four variants per post (from its own words, so it's stable): a background shape and small
  // layout changes, so the same design looks different from post to post.
  const variant = [...`${spec.template}|${spec.headline}|${spec.kicker}`].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 4;
  const plain = !TEMPLATES[spec.template]?.usesPhoto && !["newspaper", "motion", "carousel", "explainer", "reel"].includes(spec.template);
  const wrap = (cls: string, body: ReactNode) => (
    <div className={`bl-post ${cls} ${lk}${anim}${still} bl-v${variant}`} style={vars}>
      {plain && variant > 0 && <i className="bl-deco" aria-hidden="true" />}
      {body}
    </div>
  );

  switch (spec.template) {
    case "photo":
      return wrap("bl-dark bl-photo", <>
        <Media spec={spec} animate={animate} />
        <div className="bl-shade" />
        {spec.kicker && <span className="bl-chip bl-chip-p">{spec.kicker}</span>}
        <div className="bl-bottom"><h1 className="bl-h bl-h-xl"><Md text={spec.headline} /></h1>{spec.sub && <p className="bl-sub"><Md text={spec.sub} /></p>}</div>
        {foot("dark")}
      </>);
    case "reel": {
      // The 4:5 cover for thumbnails: the first scene's photo with the reel's title. The reel itself plays in ReelPlayer.
      const first = spec.reel?.scenes[0]?.image;
      const cover: PostSpec = { ...spec, media: first ? { id: "reel-cover", url: first, kind: "image" } : null, clip: null };
      return wrap("bl-dark bl-photo", <>
        <Media spec={cover} animate={false} />
        <div className="bl-shade" />
        {spec.kicker && <span className="bl-chip bl-chip-p">{spec.kicker}</span>}
        <div className="bl-bottom"><h1 className="bl-h bl-h-xl"><Md text={spec.headline} /></h1></div>
        {foot("dark")}
      </>);
    }
    case "photo_band":
      return wrap("bl-band", <>
        <Media spec={spec} animate={animate} className="bl-band-ph" />
        {spec.kicker && <span className="bl-chip bl-chip-dark">{spec.kicker}</span>}
        <div className="bl-band-box"><h1 className="bl-h bl-h-l"><Md text={spec.headline} /></h1>{spec.sub && <p className="bl-sub"><Md text={spec.sub} /></p>}</div>
        {foot(inkOn(primary, dark) === "#FFFFFF" ? "dark" : "light")}
      </>);
    case "photo_frame":
      return wrap("bl-light bl-frame", <>
        <h1 className="bl-h bl-h-l bl-frame-h"><Md text={spec.headline} /></h1>
        <Media spec={spec} animate={animate} className="bl-frame-ph" />
        {spec.note && <div className="bl-frame-note">{spec.note}</div>}
        {foot("light")}
      </>);
    case "photo_stat":
      return wrap("bl-dark bl-photo", <>
        <Media spec={spec} animate={animate} />
        <div className="bl-shade bl-shade-low" />
        <div className="bl-circ"><b>{spec.big}</b><span>{spec.bigLabel}</span></div>
        <div className="bl-bottom"><h1 className="bl-h bl-h-xl" style={{ fontSize: 100 }}><Md text={spec.headline} /></h1></div>
        {foot("dark")}
      </>);
    case "video": {
      const lines = (spec.lines.length ? spec.lines : [spec.headline]).filter(Boolean).slice(0, 3);
      return wrap("bl-dark bl-photo bl-vid", <>
        <Media spec={spec} animate={animate} kenBurns />
        <div className="bl-shade" />
        {spec.kicker && <span className="bl-chip bl-chip-live"><i />{spec.kicker}</span>}
        <div className="bl-bottom">{lines.map((l, i) => <div key={i} className="bl-vl" style={{ animationDelay: `${0.3 + i * 0.6}s` }}><Md text={l} /></div>)}</div>
        {foot("dark")}
      </>);
    }
    case "explainer":
      // The 4:5 cover for thumbnails: the explainer's title and its chapters. The video plays in ExplainerPlayer.
      return wrap(bgClass, <>
        <div className="bl-grid" />
        <div className="bl-body bl-between">
          <Kicker text={spec.explainer.chapters.slice(0, 5).join(" · ") || spec.kicker} />
          <div className="bl-stack"><h1 className="bl-h bl-h-xl"><Md text={spec.headline} /></h1>{spec.explainer.beats[0]?.subtitle && <p className="bl-sub"><Md text={spec.explainer.beats[0].subtitle} /></p>}</div>
        </div>
        {foot(onBg)}
      </>);
    case "statement":
      return wrap(bgClass, <>
        <div className="bl-grid" />
        <div className="bl-body bl-between">
          <Kicker text={spec.kicker} />
          <div className="bl-stack"><h1 className="bl-h bl-h-xl"><Md text={spec.headline} /></h1>{spec.sub && <p className="bl-sub"><Md text={spec.sub} /></p>}</div>
        </div>
        {foot(onBg)}
      </>);
    case "stat":
      return wrap(bgClass, <>
        <div className="bl-grid" />
        <div className="bl-body bl-between">
          <Kicker text={spec.kicker} />
          <div>
            <div className="bl-big">{spec.big}</div>
            <div className="bl-bar" aria-hidden="true"><i style={{ background: "var(--p)" }} /><i style={{ background: "var(--s1)" }} /><i style={{ background: "var(--s2)" }} /><i style={{ background: "var(--s3)" }} /></div>
            <h1 className="bl-h bl-h-l"><Md text={spec.headline} /></h1>
            {spec.sub && <p className="bl-sub" style={{ marginTop: 24 }}><Md text={spec.sub} /></p>}
          </div>
        </div>
        {foot(onBg)}
      </>);
    case "list":
      return wrap(bgClass, <>
        <div className="bl-grid" />
        <div className="bl-body">
          <Kicker text={spec.kicker} />
          <h1 className="bl-h bl-h-m" style={{ marginTop: 36 }}><Md text={spec.headline} /></h1>
          <div className="bl-items">
            {spec.items.slice(0, 4).map((it, i) => (
              <div className="bl-item" key={i}>
                <span className="bl-n" style={{ background: `var(--s${(i % 4) + 1})`, color: `var(--on-s${(i % 4) + 1})` }}>{i + 1}</span>
                <div>{it.title}{it.detail && <small>{it.detail}</small>}</div>
              </div>
            ))}
          </div>
        </div>
        {foot(onBg)}
      </>);
    case "chat":
      return wrap(bgClass, <>
        <div className="bl-grid" />
        <div className="bl-body bl-chat">
          {spec.bubbles.slice(0, 6).map((b, i) => <div key={i} className={`bl-bub ${b.fromCustomer ? "me" : "them"}`}>{b.text}</div>)}
          <h1 className="bl-h bl-h-m" style={{ marginTop: 36 }}><Md text={spec.headline} /></h1>
        </div>
        {foot(onBg)}
      </>);
    case "poster":
      return wrap("bl-light bl-poster", <>
        <h1 className="bl-poster-big">{(spec.big || spec.kicker || "").split(/\s+/).filter(Boolean).map((w, i) => <span key={i}>{w}</span>)}</h1>
        <div className="bl-poster-dot" /><div className="bl-poster-bar" />
        <div className="bl-poster-on"><Md text={spec.headline} /></div>
        {(spec.note || spec.sub) && <p className="bl-poster-small">{spec.note || spec.sub}</p>}
        {foot("light")}
      </>);
    case "quote":
      return wrap(`${bgClass} bl-quote`, <>
        <div className="bl-grid" />
        <div className="bl-body bl-between">
          <Kicker text={spec.kicker} />
          <div className="bl-stack">
            <span className="bl-qmark" aria-hidden="true">“</span>
            <blockquote className="bl-qtext"><Md text={spec.quote || spec.headline} /></blockquote>
            {spec.sub && <p className="bl-qby">{spec.sub}</p>}
          </div>
        </div>
        {foot(onBg)}
      </>);
    case "split":
      return wrap(`${bgClass} bl-split`, <>
        <Media spec={spec} animate={animate} className="bl-split-ph" />
        <div className="bl-split-box">
          <Kicker text={spec.kicker} />
          <h1 className="bl-h bl-h-m"><Md text={spec.headline} /></h1>
          {spec.sub && <p className="bl-sub"><Md text={spec.sub} /></p>}
        </div>
        {foot(onBg)}
      </>);
    case "versus": {
      const cols = spec.items.slice(0, 2);
      return wrap(`${bgClass} bl-versus`, <>
        <div className="bl-grid" />
        <div className="bl-body">
          <Kicker text={spec.kicker} />
          <h1 className="bl-h bl-h-m" style={{ marginTop: 30 }}><Md text={spec.headline} /></h1>
          <div className="bl-vs">
            {cols.map((c, i) => (
              <div key={i} className={`bl-vs-col${i ? " bl-vs-b" : ""}`}>
                <span className="bl-vs-label">{c.title}</span>
                <p>{c.detail}</p>
              </div>
            ))}
            {cols.length === 2 && <span className="bl-vs-mid" aria-hidden="true">vs</span>}
          </div>
        </div>
        {foot(onBg)}
      </>);
    }
    case "note":
      return wrap(`${bgClass} bl-note`, <>
        <div className="bl-grid" />
        <div className="bl-note-card">
          <div className="bl-note-bar"><span>‹ Notes</span><span>Done</span></div>
          <h1 className="bl-note-h"><Md text={spec.headline} /></h1>
          <ul>{spec.items.slice(0, 5).map((it, i) => <li key={i}><i aria-hidden="true" className={i === 0 ? "on" : ""} />{it.title}</li>)}</ul>
        </div>
        {foot(onBg)}
      </>);
    case "social": {
      const logo = logoOnLight;
      return wrap(`${bgClass} bl-social`, <>
        <div className="bl-grid" />
        <div className="bl-social-card">
          <div className="bl-social-head">
            <span className="bl-social-av">{logo ? <img src={logo} alt="" /> : brand.name.slice(0, 1)}</span>
            <span><b>{brand.name}</b><small>@{(site.split("/")[0] || brand.name).replace(/^www\./, "").split(".")[0].toLowerCase()}</small></span>
          </div>
          <p className="bl-social-text"><Md text={spec.quote || spec.headline} /></p>
          {spec.sub && <p className="bl-social-sub">{spec.sub}</p>}
          <div className="bl-social-icons" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M12 21s-7-4.4-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.6-9.5 9-9.5 9z" /></svg>
            <svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.2-4.6A8 8 0 1 1 21 12z" /></svg>
            <svg viewBox="0 0 24 24"><path d="M4 12v7h16v-7M12 3v12M7 8l5-5 5 5" /></svg>
          </div>
        </div>
        {foot(onBg)}
      </>);
    }
    case "magazine": {
      const lines = spec.items.slice(0, 3);
      return wrap("bl-dark bl-mag", <>
        <Media spec={spec} animate={animate} kenBurns />
        <div className="bl-mag-shade" />
        <div className="bl-mag-mast">{brand.name}</div>
        <div className="bl-mag-issue">{spec.kicker || new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</div>
        <div className="bl-mag-cover">
          {lines.length > 0 && <ul className="bl-mag-lines">{lines.map((l, i) => <li key={i}><b>{l.title}</b>{l.detail && <span>{l.detail}</span>}</li>)}</ul>}
          <h1 className="bl-h bl-mag-h"><Md text={spec.headline} /></h1>
          {spec.sub && <p className="bl-sub bl-mag-sub"><Md text={spec.sub} /></p>}
        </div>
        <div className="bl-mag-code" aria-hidden="true">{Array.from({ length: 22 }, (_, i) => <i key={i} style={{ width: [3, 6, 2, 4, 8, 3][i % 6] }} />)}</div>
      </>);
    }
    case "polaroid":
      return wrap(`${bgClass} bl-pola`, <>
        <div className="bl-grid" />
        <div className="bl-body bl-pola-body">
          <Kicker text={spec.kicker} />
          <div className="bl-pola-card">
            <i className="bl-pola-tape" aria-hidden="true" />
            <Media spec={spec} animate={animate} className="bl-pola-ph" />
            <p className="bl-pola-cap"><Md text={spec.headline} /></p>
          </div>
          {spec.sub && <p className="bl-sub bl-pola-sub"><Md text={spec.sub} /></p>}
        </div>
        {foot(onBg)}
      </>);
    case "ticket":
      return wrap(`${bgClass} bl-ticket`, <>
        <div className="bl-grid" />
        <div className="bl-tk">
          <div className="bl-tk-main">
            <span className="bl-tk-kicker">{spec.kicker || brand.name}</span>
            <h1 className="bl-h bl-tk-h"><Md text={spec.headline} /></h1>
            <div className="bl-tk-rows">{spec.items.slice(0, 4).map((it, i) => <div key={i}><span>{it.title}</span><b>{it.detail}</b></div>)}</div>
          </div>
          <div className="bl-tk-stub">
            <b>{spec.big || "Admit one"}</b>
            {spec.bigLabel && <span>{spec.bigLabel}</span>}
            <div className="bl-tk-code" aria-hidden="true">{Array.from({ length: 16 }, (_, i) => <i key={i} style={{ height: [3, 6, 2, 4, 8, 3][i % 6] }} />)}</div>
          </div>
        </div>
        {spec.sub && <p className="bl-sub bl-tk-sub"><Md text={spec.sub} /></p>}
        {foot(onBg)}
      </>);
    case "receipt":
      return wrap(`${bgClass} bl-receipt`, <>
        <div className="bl-grid" />
        <div className="bl-rc">
          <div className="bl-rc-head"><b>{brand.name}</b><span>{spec.kicker || site}</span></div>
          <h1 className="bl-rc-h"><Md text={spec.headline} /></h1>
          <div className="bl-rc-rule" />
          <div className="bl-rc-items">{spec.items.slice(0, 6).map((it, i) => <div key={i}><span>{it.title}</span><b>{it.detail}</b></div>)}</div>
          <div className="bl-rc-rule" />
          {(spec.big || spec.bigLabel) && <div className="bl-rc-total"><span>{spec.bigLabel || "Total"}</span><b>{spec.big}</b></div>}
          {spec.sub && <p className="bl-rc-thanks">{spec.sub}</p>}
          <div className="bl-rc-code" aria-hidden="true">{Array.from({ length: 30 }, (_, i) => <i key={i} style={{ width: [3, 6, 2, 4, 8, 3][i % 6] }} />)}</div>
        </div>
        {foot(onBg)}
      </>);
    case "sticky":
      return wrap(`${bgClass} bl-sticky`, <>
        <div className="bl-grid" />
        <div className="bl-body">
          <Kicker text={spec.kicker} />
          <h1 className="bl-h bl-h-m" style={{ marginTop: 30 }}><Md text={spec.headline} /></h1>
          <div className="bl-st-board">
            {spec.items.slice(0, 3).map((it, i) => (
              <div key={i} className={`bl-st bl-st-${i + 1}`} style={{ background: ["#FFE680", "#FFB8D2", "#B9F0C9", "#BFE3FF"][(i + variant) % 4], color: "#1E1E1E" }}>
                <i aria-hidden="true" />{it.title}{it.detail && <small>{it.detail}</small>}
              </div>
            ))}
          </div>
        </div>
        {foot(onBg)}
      </>);
    case "bigword":
      return wrap(`${bgClass} bl-bigword`, <>
        <div className="bl-bw-word" aria-hidden="true" style={{ fontSize: Math.min(430, Math.floor(1850 / Math.max(3, (spec.big || spec.kicker || "").trim().length))) }}>{(spec.big || spec.kicker || "").trim()}</div>
        <div className="bl-body bl-between bl-bw-body">
          <Kicker text={spec.kicker} />
          <div className="bl-stack"><h1 className="bl-h bl-h-m"><Md text={spec.headline} /></h1>{spec.sub && <p className="bl-sub"><Md text={spec.sub} /></p>}</div>
        </div>
        {foot(onBg)}
      </>);
    case "timeline":
      return wrap(`${bgClass} bl-timeline`, <>
        <div className="bl-grid" />
        <div className="bl-body">
          <Kicker text={spec.kicker} />
          <h1 className="bl-h bl-h-m" style={{ marginTop: 30 }}><Md text={spec.headline} /></h1>
          <ol className="bl-tl">
            {spec.items.slice(0, 5).map((it, i) => (
              <li key={i}><i style={{ background: `var(--s${(i % 4) + 1})` }} aria-hidden="true" /><span className="bl-tl-when">{it.title}</span><span className="bl-tl-what">{it.detail}</span></li>
            ))}
          </ol>
        </div>
        {foot(onBg)}
      </>);
    case "search":
      return wrap(`${bgClass} bl-search`, <>
        <div className="bl-grid" />
        <div className="bl-body">
          <Kicker text={spec.kicker} />
          <div className="bl-sr">
            <div className="bl-sr-bar">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M21 21l-5-5" /></svg>
              <span className="bl-sr-q">{(spec.headline || "").replace(/\*/g, "")}</span><i className="bl-sr-caret" aria-hidden="true" />
            </div>
            <ul className="bl-sr-list">
              {spec.items.slice(0, 4).map((it, i) => (
                <li key={i}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M21 21l-5-5" /></svg><span>{it.title}</span></li>
              ))}
            </ul>
          </div>
          {spec.sub && <p className="bl-sub bl-sr-sub"><Md text={spec.sub} /></p>}
        </div>
        {foot(onBg)}
      </>);
    case "poll":
      return wrap(`${bgClass} bl-poll`, <>
        <div className="bl-grid" />
        <div className="bl-body">
          <Kicker text={spec.kicker} />
          <h1 className="bl-h bl-h-m" style={{ marginTop: 30 }}><Md text={spec.headline} /></h1>
          <div className="bl-pl">
            {spec.items.slice(0, 3).map((it, i) => (
              <div key={i} className="bl-pl-opt"><span className="bl-pl-l" style={{ background: `var(--s${i + 1})`, color: `var(--on-s${i + 1})` }}>{"ABC"[i]}</span><span>{it.title}{it.detail && <small>{it.detail}</small>}</span></div>
            ))}
          </div>
          {spec.sub && <p className="bl-sub bl-pl-sub"><Md text={spec.sub} /></p>}
        </div>
        {foot(onBg)}
      </>);
    case "letter":
      return wrap(`${bgClass} bl-letter`, <>
        <div className="bl-grid" />
        <div className="bl-lt">
          <div className="bl-lt-paper">
            <p className="bl-lt-to">{spec.kicker || "Dear you,"}</p>
            <p className="bl-lt-body"><Md text={spec.quote || spec.headline} /></p>
            {spec.sub && <p className="bl-lt-from">{spec.sub}</p>}
          </div>
          <div className="bl-lt-env" aria-hidden="true" />
        </div>
        {foot(onBg)}
      </>);
    case "gifttag":
      return wrap(`${bgClass} bl-gift`, <>
        <div className="bl-grid" />
        <div className="bl-gt-ribbon" aria-hidden="true" /><div className="bl-gt-string" aria-hidden="true" />
        <div className="bl-gt">
          <i className="bl-gt-hole" aria-hidden="true" />
          {spec.kicker && <p className="bl-gt-to">{spec.kicker}</p>}
          <h1 className="bl-gt-h"><Md text={spec.headline} /></h1>
          {spec.sub && <p className="bl-gt-from">{spec.sub}</p>}
        </div>
        {foot(onBg)}
      </>);
    case "tree": {
      const balls = spec.items.slice(0, 5);
      return wrap(`${bgClass} bl-tree`, <>
        <div className="bl-grid" />
        <div className="bl-body">
          <Kicker text={spec.kicker} />
          <h1 className="bl-h bl-h-m" style={{ marginTop: 26 }}><Md text={spec.headline} /></h1>
        </div>
        <div className="bl-tr" aria-hidden="true">
          <span className="bl-tr-star">★</span>
          <i className="bl-tr-l bl-tr-1" /><i className="bl-tr-l bl-tr-2" /><i className="bl-tr-l bl-tr-3" /><i className="bl-tr-trunk" />
        </div>
        <div className="bl-tr-balls">
          {balls.map((b, i) => <div key={i} className={`bl-tr-b bl-tr-b${i + 1}`}><i style={{ background: `var(--s${(i % 4) + 1})` }} /><span>{b.title}</span></div>)}
        </div>
        {foot(onBg)}
      </>);
    }
    case "postcard":
      return wrap(`${bgClass} bl-postcard`, <>
        <div className="bl-grid" />
        <div className="bl-pc">
          <div className="bl-pc-left">
            {spec.kicker && <span className="bl-pc-kicker">{spec.kicker}</span>}
            <p className="bl-pc-msg"><Md text={spec.headline} /></p>
            {spec.sub && <p className="bl-pc-sign">{spec.sub}</p>}
          </div>
          <div className="bl-pc-right">
            <div className="bl-pc-stamp"><span>{spec.big || brand.name}</span></div>
            <div className="bl-pc-mark" aria-hidden="true">{brand.name.toUpperCase()} · POST</div>
            <div className="bl-pc-lines">{[spec.note || "To: you", "", ""].map((l, i) => <span key={i}>{l}</span>)}</div>
          </div>
        </div>
        {foot(onBg)}
      </>);
    case "nowplaying":
      return wrap(`${bgClass} bl-np`, <>
        <div className="bl-grid" />
        <div className="bl-np-card">
          <div className="bl-np-top"><span>{spec.kicker || "Now playing"}</span><span>•••</span></div>
          <div className="bl-np-art">{spec.media?.url ? <Media spec={spec} animate={animate} className="bl-np-ph" /> : <span>{brand.name.slice(0, 1)}</span>}</div>
          <h1 className="bl-np-title"><Md text={spec.headline} /></h1>
          <p className="bl-np-artist">{spec.sub || brand.name}</p>
          <div className="bl-np-bar"><i /></div>
          <div className="bl-np-time"><span>1:24</span><span>3:12</span></div>
          <div className="bl-np-ctrl" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6L18 6v12z" /></svg>
            <b><svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg></b>
            <svg viewBox="0 0 24 24"><path d="M16 6h2v12h-2zM6 18V6l8.5 6z" /></svg>
          </div>
          {spec.items.length > 0 && <div className="bl-np-next"><span>Up next</span>{spec.items.slice(0, 2).map((it, i) => <p key={i}>{it.title}</p>)}</div>}
        </div>
        {foot(onBg)}
      </>);
    case "calendar":
      return wrap(`${bgClass} bl-calpage`, <>
        <div className="bl-grid" />
        <div className="bl-cp">
          <div className="bl-cp-rings" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div>
          <div className="bl-cp-month">{spec.bigLabel || new Date().toLocaleDateString("en-GB", { month: "long" })}</div>
          <div className="bl-cp-day">{spec.big || new Date().getDate()}</div>
          {spec.kicker && <div className="bl-cp-wd">{spec.kicker}</div>}
          <h1 className="bl-cp-h"><Md text={spec.headline} /></h1>
          {spec.sub && <p className="bl-cp-sub">{spec.sub}</p>}
        </div>
        {foot(onBg)}
      </>);
    case "forecast": {
      const days = spec.items.slice(0, 4);
      const icon = (i: number) => ["M12 4v2m0 12v2M4 12h2m12 0h2M6.3 6.3l1.4 1.4m8.6 8.6l1.4 1.4M6.3 17.7l1.4-1.4m8.6-8.6l1.4-1.4M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z", "M7 18a4 4 0 0 1-.6-8A5.5 5.5 0 0 1 17 9.5a3.5 3.5 0 0 1 .5 7z", "M12 3v2M5.6 5.6l1.4 1.4M3 12h2M9 12a3 3 0 0 1 5.2-2M8 19a3.5 3.5 0 0 1 0-7 5 5 0 0 1 9.6 1.5A3 3 0 0 1 17 19z", "M8 14l-1 3m5-3l-1 3m5-3l-1 3M7 12a4 4 0 0 1-.6-8A5.5 5.5 0 0 1 17 3.5a3.5 3.5 0 0 1 .5 7z"][i % 4];
      return wrap(`${bgClass} bl-forecast`, <>
        <div className="bl-grid" />
        <div className="bl-fc">
          <div className="bl-fc-now">
            <span className="bl-fc-place">{spec.kicker || "Today's forecast"}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon(0)} /></svg>
            <h1 className="bl-fc-h"><Md text={spec.headline} /></h1>
            {spec.sub && <p className="bl-fc-sub">{spec.sub}</p>}
          </div>
          {days.length > 0 && <div className="bl-fc-days">{days.map((d, i) => (
            <div key={i}><span>{d.title}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon(i + 1)} /></svg><b>{d.detail}</b></div>
          ))}</div>}
        </div>
        {foot(onBg)}
      </>);
    }
    case "venn": {
      const [a, b] = spec.items;
      return wrap(`${bgClass} bl-venn`, <>
        <div className="bl-grid" />
        <div className="bl-body">
          <Kicker text={spec.kicker} />
          <h1 className="bl-h bl-h-m" style={{ marginTop: 26 }}><Md text={spec.headline} /></h1>
          <div className="bl-vn">
            <div className="bl-vn-c bl-vn-a"><span>{a?.title}</span></div>
            <div className="bl-vn-c bl-vn-b"><span>{b?.title}</span></div>
            <div className="bl-vn-mid">{spec.big || brand.name}</div>
          </div>
          {spec.sub && <p className="bl-sub bl-vn-sub"><Md text={spec.sub} /></p>}
        </div>
        {foot(onBg)}
      </>);
    }
    case "newspaper":
      return wrap("bl-light bl-news", <>
        <div className="bl-nw">
          <div className="bl-nw-mast">The {brand.name} Times</div>
          <div className="bl-nw-bar"><span>{spec.kicker || "Special edition"}</span><span>{new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</span></div>
          <h1 className="bl-nw-h"><Md text={spec.headline} /></h1>
          {spec.sub && <p className="bl-nw-sub">{spec.sub}</p>}
          <div className="bl-nw-cols">
            {spec.media?.url ? <Media spec={spec} animate={animate} className="bl-nw-ph" /> : <div className="bl-nw-ph bl-nw-blank" aria-hidden="true" />}
            <div className="bl-nw-side">{spec.items.slice(0, 2).map((it, i) => <div key={i}><b>{it.title}</b><p>{it.detail}</p></div>)}</div>
          </div>
        </div>
        {foot("light")}
      </>);
    case "carousel": {
      const slides = spec.slides.length ? spec.slides : [{ layout: "cover" as const, kicker: spec.kicker, headline: spec.headline, body: spec.sub, big: "" }];
      const i = Math.min(Math.max(0, slide), slides.length - 1);
      const sl = slides[i];
      const count = <span className="bl-count">{i + 1}/{slides.length}</span>;
      const pointNo = slides.slice(0, i + 1).filter((x) => x.layout === "point").length;
      if (sl.layout === "cover") {
        const photo = !!spec.media?.url || !!spec.imagePrompt.trim();
        return wrap(`bl-dark ${photo ? "bl-photo" : ""} bl-car`, <>
          {photo ? <><Media spec={spec} animate={animate} /><div className="bl-shade" /></> : <div className="bl-grid" />}
          {count}
          {sl.kicker && <span className="bl-chip bl-chip-p">{sl.kicker}</span>}
          <div className="bl-bottom">
            <h1 className="bl-h bl-h-xl"><Md text={sl.headline} /></h1>
            {sl.body && <p className="bl-sub"><Md text={sl.body} /></p>}
            <span className="bl-swipe">Swipe <i>→</i></span>
          </div>
          {foot("dark")}
        </>);
      }
      if (sl.layout === "cta") {
        return wrap("bl-band bl-car bl-car-cta", <>
          {count}
          <div className="bl-car-mid">
            <h1 className="bl-h bl-h-xl"><Md text={sl.headline} /></h1>
            {sl.body && <p className="bl-car-body">{sl.body}</p>}
          </div>
          {foot(inkOn(primary, dark) === "#FFFFFF" ? "dark" : "light")}
        </>);
      }
      const theme = i % 2 ? "light" : "dark";
      return wrap(`bl-${theme} bl-car`, <>
        <div className="bl-grid" />
        {count}
        <div className="bl-car-mid">
          {sl.kicker && <div className="bl-kicker"><span className="dot" />{sl.kicker}</div>}
          {sl.layout === "point" && <span className="bl-car-n" style={{ background: `var(--s${((pointNo - 1) % 4) + 1})`, color: `var(--on-s${((pointNo - 1) % 4) + 1})` }}>{pointNo}</span>}
          {sl.layout === "stat" && sl.big && <div className="bl-big">{sl.big}</div>}
          {sl.layout === "quote" && <span className="bl-car-q" aria-hidden="true">“</span>}
          <h1 className={`bl-h ${sl.layout === "quote" ? "bl-h-m" : "bl-h-l"}`}><Md text={sl.headline} /></h1>
          {sl.body && <p className="bl-car-body">{sl.body}</p>}
        </div>
        {foot(theme)}
      </>);
    }
    case "motion":
    default:
      return <Motion spec={spec} vars={vars} logo={logoOnLight} name={brand.name} animate={animate} look={lk} />;
  }
}

/** The post's photo, or its video clip when there is one. */
function Media(props: { spec: PostSpec; animate: boolean; className?: string; kenBurns?: boolean }) {
  // The box takes the layout (size, position, corners); the photo fills it, with a tint layer above for duotone looks.
  return <div className={`bl-ph ${props.className ?? ""}`}><MediaFill {...props} /><i className="bl-tint" aria-hidden="true" /></div>;
}

function MediaFill({ spec, animate, kenBurns = false }: { spec: PostSpec; animate: boolean; className?: string; kenBurns?: boolean }) {
  const cls = "bl-fill";
  if (animate && spec.clip?.url) {
    return <video className={cls} src={spec.clip.url} poster={spec.media?.url} crossOrigin="anonymous" muted loop playsInline autoPlay preload="auto" style={focusStyle(spec.media?.focus)} />;
  }
  if (spec.media?.url) {
    // Thumbnails load a small, resized copy; the full photo is used for previews and downloads.
    const src = !animate && isOurFile(spec.media.url)
      ? `/_next/image?url=${encodeURIComponent(spec.media.url)}&w=384&q=70`
      : spec.media.url;
    return <img className={`${cls}${kenBurns && !spec.clip ? " bl-kb" : ""}`} src={src} crossOrigin="anonymous" alt="" loading={animate ? "eager" : "lazy"} decoding="async" style={focusStyle(spec.media.focus)} />;
  }
  return <div className={`${cls} bl-ph-wait`}><span>Photo not ready yet</span></div>;
}

function Kicker({ text }: { text: string }) {
  if (!text) return <span />;
  return <div className="bl-kicker"><span className="dot" />{text}</div>;
}

const ROUTE = "M120 300 C260 380 330 520 470 560 S700 610 760 760 S900 900 980 980";

function Motion({ spec, vars, logo, name, animate, look }: { spec: PostSpec; vars: CSSProperties; logo: string | null; name: string; animate: boolean; look: string }) {
  const lines = spec.lines.filter(Boolean).slice(0, 3);
  const lineStart = 1.2, step = 0.9;
  const endAt = Math.min(MOTION_SECONDS - 2.4, lineStart + lines.length * step + 2.4);
  const delay = (s: number): CSSProperties => ({ animationDelay: `${s}s` });
  return (
    <div className={`bl-post bl-dark bl-motion ${look} ${animate ? "" : "bl-still"}`} style={vars}>
      <div className="bl-grid" />
      <svg className="bl-route" viewBox="0 0 1080 1350" width="1080" height="1350" aria-hidden="true">
        <path d={ROUTE} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="18" strokeLinecap="round" />
        <path d={ROUTE} fill="none" stroke="var(--p)" strokeWidth="8" strokeLinecap="round" opacity="0.55" />
        <circle cx="300" cy="420" r="12" fill="var(--s1)" /><circle cx="560" cy="590" r="12" fill="var(--s2)" />
        <circle cx="760" cy="760" r="12" fill="var(--s3)" /><circle cx="900" cy="920" r="12" fill="var(--s4)" />
      </svg>
      <div className="bl-mover" style={{ offsetPath: `path('${ROUTE}')` } as CSSProperties} />
      {spec.kicker && <div className="bl-mkicker"><span className="dot" />{spec.kicker}</div>}
      <div className="bl-lines">{lines.map((l, i) => <div className="bl-ln" key={i} style={delay(lineStart + i * step)}><Md text={l} /></div>)}</div>
      <div className="bl-end" style={delay(endAt)}>
        <h2><Md text={spec.endline || spec.headline} /></h2>
        {spec.cta && <div className="bl-cta">{spec.cta}</div>}
        {logo ? <img src={logo} alt={name} /> : <span className="bl-word">{name}</span>}
      </div>
    </div>
  );
}

/** Crops a photo around its focus (faces, product) instead of its middle, in every frame shape. */
function focusStyle(f: { x: number; y: number } | null | undefined): CSSProperties | undefined {
  return f ? { objectPosition: `${f.x}% ${f.y}%` } : undefined;
}
