"use client";
import { recordCanvas } from "./canvasVideo";
import { ensureFonts } from "./export";
import { drawIcon } from "./icons";
import { videoStyleFor, withMoment, type BrandProfile, type PostSpec, type VideoStyle } from "./types";

// Explainers are drawn on a 1080×1920 canvas: the voice-over written out word by word along the top
// (key words highlighted), an optional chapter bar, and animated cards, numbers, checklists and
// simple drawn product screens that change with each phrase, over the voice-over and sound effects. Nothing is a real screenshot: every screen is drawn from shapes and icons.
// The same drawing powers the in-app preview and the MP4 export.

export const EX_W = 1080;
export const EX_H = 1920;
const END_CARD = 2.0;
const VOICE_DELAY = 0.1;

type Beat = PostSpec["explainer"]["beats"][number];
/** A spoken word and when it is said (seconds into its beat); chunk is the caption line group it shows in. */
export type Word = { text: string; at: number; key: boolean; chunk: number };
export type LoadedBeat = {
  beat: Beat; voice: AudioBuffer | null; start: number; dur: number;
  words: Word[];
  /** When each caption chunk starts (seconds into the beat). */
  chunks: number[];
  /** When each of the beat's items appears: one new thing per phrase. */
  appear: number[];
  /** When the speech starts and ends within the beat. */
  speech: { start: number; end: number };
  /** The beat's own drawn scene, split into layers that come in one step at a time. */
  layers?: { img: HTMLImageElement; at: number }[];
  /** How to scale and move the scene so its drawing fills the visual area. */
  sceneFit?: { s: number; x: number; y: number };
};
export type LoadedExplainer = { beats: LoadedBeat[]; logo: HTMLImageElement | null; total: number; music?: AudioBuffer | null };
export type ExplainerInput = { spec: PostSpec; brand: BrandProfile; logo: string | null };

async function loadAudio(url: string | null): Promise<AudioBuffer | null> {
  if (!url) return null;
  try {
    return await new OfflineAudioContext(2, 1, 44100).decodeAudioData(await (await fetch(url)).arrayBuffer());
  } catch {
    return null;
  }
}
function loadImage(src: string | null): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Where the speech is in a voice line: the first and last moments above a quiet level. */
export function speechSpan(buf: AudioBuffer): { start: number; end: number } {
  const d = buf.getChannelData(0), quiet = 0.02, step = 64;
  let a = 0; while (a < d.length && Math.abs(d[a]) < quiet) a += step;
  let z = d.length - 1; while (z > a && Math.abs(d[z]) < quiet) z -= step;
  return a >= z ? { start: 0, end: buf.duration } : { start: a / buf.sampleRate, end: z / buf.sampleRate };
}

/**
 * The stretches of speech in a voice line, split at its pauses (quiet gaps of 0.12s or more):
 * these line up with the commas and full stops in the script.
 */
export function speechParts(buf: AudioBuffer, span: { start: number; end: number }): { start: number; end: number }[] {
  const d = buf.getChannelData(0), win = Math.round(buf.sampleRate * 0.01);
  const parts: { start: number; end: number }[] = [];
  let quietFrom = -1, partStart = span.start;
  for (let i = Math.floor(span.start * buf.sampleRate); i + win < Math.min(d.length, span.end * buf.sampleRate); i += win) {
    let sum = 0; for (let j = i; j < i + win; j++) sum += d[j] * d[j];
    const t = i / buf.sampleRate, quiet = Math.sqrt(sum / win) < 0.012;
    if (quiet && quietFrom < 0) quietFrom = t;
    if (!quiet && quietFrom >= 0) {
      if (t - quietFrom >= 0.12 && quietFrom > partStart) { parts.push({ start: partStart, end: quietFrom }); partStart = t; }
      quietFrom = -1;
    }
  }
  parts.push({ start: partStart, end: span.end });
  return parts;
}

const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}%$£€']/gu, "");

/**
 * When each word is said. The voice lines come without word timings, so words share the speech
 * time by length, with a pause after commas and full stops: close enough to follow the voice.
 */
export function timeWords(beat: Beat, span: { start: number; end: number }, parts: { start: number; end: number }[] = []): { words: Word[]; chunks: number[] } {
  const raw = beat.voiceover.replace(/\*/g, "").split(/\s+/).filter(Boolean);
  // Phrases end at punctuation. When the voice has exactly one pause per phrase break, each phrase
  // is timed inside its own stretch of speech, which keeps the words on the voice.
  const phraseEnds = raw.map((w, i) => i < raw.length - 1 && /[.!?,;:]$/.test(w));
  const phrases = phraseEnds.filter(Boolean).length + 1;
  const aligned = parts.length > 1 && parts.length === phrases;
  const keys = new Set([...(beat.subtitle || "").matchAll(/\*([^*]+)\*/g)].flatMap((m) => m[1].split(/\s+/).map(bare)).filter(Boolean));
  const weight = raw.map((w) => 2 + w.replace(/[^\p{L}\p{N}]/gu, "").length);
  const pause: number[] = raw.map((w) => (/[.!?]$/.test(w) ? 5 : /[,;:—–-]$/.test(w) ? 3 : 0));
  const total = weight.reduce((a, b) => a + b, 0) + pause.slice(0, -1).reduce((a, b) => a + b, 0) || 1;
  const len = Math.max(0.3, span.end - span.start);
  // Within-phrase timing when aligned: each phrase's words share its stretch of speech by length.
  const phraseOf: number[] = []; { let ph = 0; raw.forEach((_, i) => { phraseOf.push(ph); if (phraseEnds[i]) ph++; }); }
  const phraseWeight = Array.from({ length: phrases }, (_, ph) => raw.reduce((a, _, i) => a + (phraseOf[i] === ph ? weight[i] : 0), 0) || 1);
  const phraseAcc = new Array(phrases).fill(0);
  let acc = 0, chunk = 0, inChunk = 0, chars = 0, keysUsed = 0;
  const chunks: number[] = [];
  const words = raw.map((text, i) => {
    // A new caption chunk after a full stop or comma, or once it has 5 words (fewer if they're long).
    if (i > 0 && (/[.!?,;:]$/.test(raw[i - 1]) || inChunk >= 5 || chars > 26)) { chunk++; inChunk = 0; chars = 0; }
    const ph = phraseOf[i];
    const at = aligned
      ? parts[ph].start + (phraseAcc[ph] / phraseWeight[ph]) * (parts[ph].end - parts[ph].start)
      : span.start + (acc / total) * len;
    phraseAcc[ph] += weight[i];
    if (inChunk === 0) chunks.push(at);
    inChunk++; chars += text.length + 1;
    acc += weight[i] + pause[i];
    const isKey = keysUsed < 3 && (keys.has(bare(text)) || /\d/.test(text));
    if (isKey) keysUsed++;
    return { text, at, key: isKey, chunk };
  });
  return { words, chunks };
}

/** Lays out the timeline: each beat lasts as long as its voice line (or a reading pace without one). */
export function layoutExplainer(spec: PostSpec, voices: (AudioBuffer | null)[], logo: HTMLImageElement | null = null): LoadedExplainer {
  let t = 0;
  const beats = spec.explainer.beats.map((beat, i) => {
    const count = beat.voiceover.split(/\s+/).filter(Boolean).length;
    const voice = voices[i] ?? null;
    // Tight cuts: the next beat starts right after the voice line ends.
    const dur = Math.max(1.6, (voice?.duration ?? count * 0.32) + VOICE_DELAY + 0.1);
    const span = voice ? speechSpan(voice) : { start: 0, end: count * 0.32 };
    const speech = { start: VOICE_DELAY + span.start, end: VOICE_DELAY + span.end };
    const parts = voice ? speechParts(voice, span).map((p) => ({ start: VOICE_DELAY + p.start, end: VOICE_DELAY + p.end })) : [];
    const { words, chunks } = timeWords(beat, speech, parts);
    // One new thing on screen per phrase: items land on the caption chunks, spread across the line.
    const n = Math.min(3, beat.items.length);
    const appear = Array.from({ length: n }, (_, k) => {
      const c = chunks.length >= n ? chunks[Math.round((k * chunks.length) / n)] : speech.start + ((speech.end - speech.start) * k) / Math.max(1, n);
      return Math.max(0.08, (c ?? speech.start) - 0.05);
    });
    const b: LoadedBeat = { beat, voice, start: t, dur, words, chunks, appear, speech };
    t += dur;
    return b;
  });
  return { beats, logo, total: t + END_CARD };
}

/**
 * Loads the brand's fonts and the style's extra font. A canvas doesn't ask for fonts as it draws,
 * so each is loaded by name (with a time limit, so a slow font never holds the video up).
 */
export async function loadExplainerFonts(brand: BrandProfile): Promise<void> {
  const style = explainerStyleOf(brand);
  const families = [brand.fonts.display, brand.fonts.body, style === "tech" ? "JetBrains Mono" : style === "paper" ? "Caveat" : ""].filter(Boolean);
  ensureFonts(families);
  const load = Promise.all(families.flatMap((f) => [600, 700].map((w) => document.fonts.load(`${w} 40px "${f}"`).catch(() => [])))).then(() => document.fonts.ready);
  await Promise.race([load, new Promise((r) => setTimeout(r, 4000))]);
}

export async function loadExplainer({ spec, brand, logo }: ExplainerInput): Promise<LoadedExplainer> {
  await loadExplainerFonts(brand);
  const [voices, logoImg, music] = await Promise.all([Promise.all(spec.explainer.beats.map((_, i) => loadAudio(spec.explainerAudio?.[i] ?? null))), loadImage(logo), loadAudio(spec.explainerMusic ?? null)]);
  const ex = { ...layoutExplainer(spec, voices, logoImg), music };
  await attachScenes(ex, spec, brand);
  return ex;
}

/** Loads each beat's drawn scene (if it has one for its current line) as layers timed to the speech. */
export async function attachScenes(ex: LoadedExplainer, spec: PostSpec, brand: BrandProfile): Promise<void> {
  const scenes = spec.explainerScenes ?? [];
  if (scenes.some(Boolean)) {
    const fontCss = await embeddedFontCss(sceneFonts(brand)).catch(() => "");
    await Promise.all(ex.beats.map(async (lb, i) => {
      const scene = scenes[i];
      if (!scene || scene.say !== lb.beat.voiceover || lb.beat.visual?.trim().toLowerCase() === "cta") return;
      const layers = await sceneLayers(scene.svg, fontCss).catch(() => null);
      if (!layers?.length) return;
      // Step 0 is there from the first frame; each later step lands just ahead of its phrase.
      // With fewer phrases than steps, the steps are spread evenly through the speech instead.
      const m = layers.length, c = lb.chunks, { start, end } = lb.speech;
      lb.layers = layers.map((img, k) => ({
        img,
        at: k === 0 ? 0 : Math.max(0.25, (c.length >= m ? c[Math.round((k * c.length) / m)] : start + ((end - start) * 0.6 * k) / (m - 1)) - 0.15),
      }));
      // If the browser won't let the drawing be read back, it would also block saving the video,
      // so that beat keeps the built-in cards.
      try { lb.sceneFit = sceneFit(layers); } catch { lb.layers = undefined; }
    }));
  }
}

// ---------- drawn scenes ----------
function sceneFonts(brand: BrandProfile): string[] {
  const style = explainerStyleOf(brand);
  return [...new Set([brand.fonts.display, brand.fonts.body, style === "tech" ? "JetBrains Mono" : style === "paper" ? "Caveat" : ""].filter(Boolean))];
}

const fontCssCache = new Map<string, Promise<string>>();
/**
 * An SVG drawn as an image can't see the page's fonts, so each scene carries its fonts inside it:
 * the Google Fonts CSS with the font files turned into data URLs (Latin only, to keep it small).
 */
function embeddedFontCss(families: string[]): Promise<string> {
  const key = families.join("|");
  if (!fontCssCache.has(key)) fontCssCache.set(key, (async () => {
    const parts = await Promise.all(families.map(async (f) => {
      const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(f)}:wght@400;600;700;800&display=swap`)).text();
      const blocks = css.split(/(?=\/\* )/).filter((b) => b.includes("@font-face"));
      const latin = blocks.filter((b) => b.startsWith("/* latin */"));
      const keep = (latin.length ? latin : blocks).join("\n");
      const urls = [...new Set([...keep.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))];
      const data = await Promise.all(urls.map(async (u) => {
        const blob = await (await fetch(u)).blob();
        return new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(blob); });
      }));
      return urls.reduce((out, u, i) => out.split(u).join(data[i]), keep);
    }).map((p) => p.catch(() => "")));
    return parts.join("\n");
  })());
  return fontCssCache.get(key)!;
}

/** Splits a scene into one image per data-step group (in step order), each with the shared defs and fonts. */
async function sceneLayers(svg: string, fontCss: string): Promise<HTMLImageElement[]> {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (root.nodeName !== "svg" || doc.getElementsByTagName("parsererror").length) return [];
  const shared: Element[] = [];
  const steps = new Map<number, Element[]>();
  for (const el of Array.from(root.children)) {
    const name = el.nodeName.toLowerCase();
    if (name === "defs" || name === "style") { shared.push(el); continue; }
    const n = Math.max(0, Math.min(6, parseInt(el.getAttribute("data-step") ?? "0", 10) || 0));
    steps.set(n, [...(steps.get(n) ?? []), el]);
  }
  const order = [...steps.keys()].sort((a, b) => a - b);
  const ser = new XMLSerializer();
  const imgs = await Promise.all(order.map((n) => {
    const layer = root.cloneNode(false) as Element;
    layer.setAttribute("width", "1080"); layer.setAttribute("height", "940");
    if (!layer.getAttribute("viewBox")) layer.setAttribute("viewBox", "0 0 1080 940");
    if (fontCss) { const st = doc.createElementNS("http://www.w3.org/2000/svg", "style"); st.textContent = fontCss; layer.appendChild(st); }
    for (const el of shared) layer.appendChild(el.cloneNode(true));
    for (const el of steps.get(n)!) layer.appendChild(el.cloneNode(true));
    return loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(ser.serializeToString(layer))}`);
  }));
  return imgs.filter((i): i is HTMLImageElement => !!i);
}

/** Finds where a scene's drawing actually is and how much to enlarge it to fill the area (up to 1.4x). */
function sceneFit(layers: HTMLImageElement[]): { s: number; x: number; y: number } {
  const W = 270, H = 235, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return { s: 1, x: 540, y: 470 };
  for (const img of layers) g.drawImage(img, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return { s: 1, x: 540, y: 470 };
  const bw = ((x1 - x0 + 1) / W) * 1080, bh = ((y1 - y0 + 1) / H) * 940;
  return { s: Math.max(1, Math.min(1.4, (1080 * 0.94) / bw, (940 * 0.97) / bh)), x: ((x0 + x1 + 1) / 2 / W) * 1080, y: ((y0 + y1 + 1) / 2 / H) * 940 };
}

/** Draws a beat's scene: each layer comes in with the style's own motion when its phrase is said. */
function drawScene(ctx: CanvasRenderingContext2D, layers: NonNullable<LoadedBeat["layers"]>, t: number, th: Theme, fit = { s: 1, x: 540, y: 470 }) {
  const h = BOTTOM - TOP + 20, w = (h * 1080) / 940, x = (EX_W - w) / 2, y = TOP - 10;
  // Centre the drawing in the area and enlarge it if it was drawn small.
  const k0 = w / 1080;
  ctx.save();
  ctx.translate(EX_W / 2, y + h / 2); ctx.scale(fit.s, fit.s); ctx.translate(-(x + fit.x * k0), -(y + fit.y * k0));
  for (const [k, { img, at }] of layers.entries()) {
    const raw = prog(t, at, k === 0 ? 0.3 : 0.35);
    if (raw <= 0) continue;
    ctx.save();
    if (th.style === "tech") {
      // Wipes in from the left, like a screen drawing itself.
      const p = easeOut(raw);
      ctx.beginPath(); ctx.rect(x, y, w * p, h); ctx.clip();
      ctx.globalAlpha *= clamp(raw * 2);
    } else if (th.style === "clean") {
      const p = easeOut(raw);
      ctx.globalAlpha *= p;
      ctx.translate(0, (1 - p) * 40);
    } else {
      // Pops in from its middle (overshooting for bold and punch), paper with a little wobble.
      const p = th.pop(raw);
      const s = 0.82 + 0.18 * p;
      ctx.globalAlpha *= clamp(raw * 2.2);
      const px = x + fit.x * k0, py = y + fit.y * k0; // the drawing's own middle
      ctx.translate(px, py);
      if (th.style === "paper") ctx.rotate((1 - p) * (k % 2 ? 0.05 : -0.05));
      ctx.scale(s, s);
      ctx.translate(-px, -py);
    }
    ctx.drawImage(img, x, y, w, h);
    ctx.restore();
  }
  ctx.restore();
}

// ---------- helpers ----------
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const easeOut = (x: number) => 1 - (1 - clamp(x)) ** 3;
const easeBack = (x: number) => { const c = 1.7; const p = clamp(x) - 1; return 1 + (c + 1) * p ** 3 + c * p ** 2; };
/** 0 → 1 over `len` seconds starting at `at`. */
const prog = (t: number, at: number, len = 0.45) => clamp((t - at) / len);

function lum(hex: string) {
  const n = parseInt((hex || "#000000").replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const inkOn = (bg: string) => (lum(bg) > 0.42 ? "#111111" : "#FFFFFF");
const hex = (c: string | undefined, fallback: string) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : fallback);

/**
 * Explainer styles: each is a whole motion-design language (background, cards, captions, motion),
 * and the brand's own look (emphasis, corners, type, colours, fonts) is layered on top, so two
 * brands' explainers never look alike.
 */
export type ExplainerStyleId = VideoStyle;
type CardKind = "hard" | "soft" | "line" | "paper";
type Caption = "box" | "colour" | "underline" | "italic" | "marker" | "plain";
type Theme = {
  style: ExplainerStyleId;
  primary: string;
  /** Highlights, ticks and the progress bar: stands out on the background. */
  accent: string;
  /** Text on the background. */
  dark: string;
  /** Card outlines and hard shadows. */
  line: string;
  /** The background. */
  paper: string;
  /** Plain card fill. */
  surface: string;
  /** The featured card (first stat, quote, call to action). */
  hero: string;
  /** The tile behind a card's icon, and the icon's colour. */
  iconBox: string; iconInk: string;
  /** Card fills for a row of cards. */
  colours: string[];
  /** The phone's body, and the end card's background. */
  frame: string; end: string;
  display: string; body: string;
  /** Small labels (chapters, stat labels): monospace in the tech style. */
  label: string;
  /** Card subtitles: handwritten in the paper style. */
  note: string;
  card: CardKind; caption: Caption;
  /** Corner radius multiplier (the brand's corners). */
  round: number;
  /** Caption weight and case (the brand's type). */
  weight: number; caps: boolean;
  /** Captions centred, or left-aligned (the brand's alignment). */
  align: "left" | "center";
  /** How things land: a springy overshoot or a smooth glide. */
  pop: (x: number) => number;
  /** Cards sit slightly askew (paper). */
  tilt: number;
};

const mix = (a: string, b: string, f: number) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return "#" + x.map((c, i) => Math.round(c + (y[i] - c) * f).toString(16).padStart(2, "0")).join("");
};

/** The style a brand's explainers use: the one it picked, else one that suits its look. */
export const explainerStyleOf = (brand: BrandProfile): ExplainerStyleId => videoStyleFor(brand.look);

function themeOf(brand: BrandProfile): Theme {
  const style = explainerStyleOf(brand);
  const look = brand.look;
  const primary = hex(brand.colors.primary, "#FF5A36");
  const dark = lum(hex(brand.colors.dark, "#111111")) < 0.2 ? hex(brand.colors.dark, "#111111") : "#111111";
  const light = hex(brand.colors.light, "#F6F2EA");
  const paper = lum(light) > 0.7 ? light : "#F6F2EA";
  const support = (brand.colors.supporting ?? []).map((c) => hex(c, "")).filter((c) => c && Math.abs(lum(c) - lum(paper)) > 0.08);
  const display = brand.fonts.display || "Inter", body = brand.fonts.body || brand.fonts.display || "Inter";
  const emphasis = look?.emphasis ?? "classic";
  const caption: Caption = emphasis === "color" ? "colour" : emphasis === "underline" ? "underline" : emphasis === "italic" ? "italic" : emphasis === "none" ? "plain" : style === "paper" ? "marker" : "box";
  const base = {
    style, primary, display, body, label: body, note: body, caption,
    round: look?.corners === "sharp" ? 0.25 : look?.corners === "round" ? 1.6 : 1,
    weight: look?.type === "editorial" ? 700 : look?.type === "light" ? 600 : 800,
    caps: look?.type === "caps",
    align: (look?.align === "left" ? "left" : "center") as "left" | "center",
    pop: easeBack, tilt: 0,
  };
  // A bright version of the brand colour, for dark backgrounds.
  const glow = lum(primary) < 0.18 ? mix(primary, "#FFFFFF", 0.45) : primary;
  switch (style) {
    case "clean":
      return { ...base, accent: primary, dark, line: "rgba(17,17,17,0.08)", paper: "#FFFFFF", surface: "#FFFFFF", hero: primary,
        iconBox: mix(primary, "#FFFFFF", 0.86), iconInk: primary, colours: ["#FFFFFF"], frame: "#16181D", end: primary,
        card: "soft", pop: easeOut };
    case "tech":
      return { ...base, accent: glow, dark: "#F2F4F7", line: "rgba(255,255,255,0.16)", paper: "#0A0C10", surface: "#12161D", hero: mix(glow, "#12161D", 0.82),
        iconBox: mix(glow, "#12161D", 0.8), iconInk: glow, colours: ["#12161D"], frame: "#000000", end: "#000000",
        label: "JetBrains Mono", card: "line", caption: caption === "box" ? "underline" : caption, pop: easeOut };
    case "paper":
      return { ...base, accent: primary, dark: "#1E1C1A", line: "#1E1C1A", paper: "#F7F3EA", surface: "#FFFDF8", hero: mix(primary, "#FFFFFF", 0.2),
        iconBox: "#FFFFFF", iconInk: "#1E1C1A", colours: [primary, ...support].slice(0, 3).map((c) => mix(c, "#FFFFFF", 0.62)), frame: "#1E1C1A", end: "#1E1C1A",
        note: "Caveat", card: "paper", tilt: 0.035 };
    case "punch": {
      const ink = inkOn(primary);
      const pop = support.find((c) => Math.abs(lum(c) - lum(primary)) > 0.25) ?? (ink === "#FFFFFF" ? "#FFD23F" : dark);
      return { ...base, accent: pop, dark: ink, line: dark, paper: primary, surface: "#FFFFFF", hero: dark,
        iconBox: mix(primary, "#FFFFFF", 0.85), iconInk: dark, colours: ["#FFFFFF", mix(pop, "#FFFFFF", 0.3)], frame: dark, end: dark,
        card: "hard" };
    }
    default:
      return { ...base, accent: primary, dark, line: dark, paper, surface: "#FFFFFF", hero: primary,
        iconBox: "#FFFFFF", iconInk: dark, colours: [primary, ...support, "#FFD23F", "#3EC1F3", "#7BD389"].slice(0, 4), frame: dark, end: dark,
        card: "hard" };
  }
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const test = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(test).width > maxWidth) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}
/** Shrinks the font until the text fits in `maxLines` lines. Returns the size used and the lines. */
function fit(ctx: CanvasRenderingContext2D, text: string, weight: number, family: string, size: number, maxWidth: number, maxLines: number, min = 26): { size: number; lines: string[] } {
  for (let s = size; s >= min; s -= 4) {
    ctx.font = `${weight} ${s}px "${family}", sans-serif`;
    const lines = wrapText(ctx, text, maxWidth);
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxWidth)) return { size: s, lines };
  }
  ctx.font = `${weight} ${min}px "${family}", sans-serif`;
  return { size: min, lines: wrapText(ctx, text, maxWidth).slice(0, maxLines) };
}

/** A card in the style's language: hard outline and offset shadow, soft shadow, thin line or paper. */
function card(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string, th: Theme, r = 28, shadow = 10) {
  r = Math.min(h / 2, w / 2, r * th.round);
  ctx.save();
  if (th.card === "hard") {
    ctx.fillStyle = th.line;
    ctx.beginPath(); ctx.roundRect(x + shadow, y + shadow, w, h, r); ctx.fill();
    ctx.fillStyle = fill;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = th.line; ctx.stroke();
  } else if (th.card === "line") {
    ctx.fillStyle = fill;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = fill === th.hero ? th.accent : th.line; ctx.stroke();
  } else {
    const paper = th.card === "paper";
    ctx.shadowColor = paper ? "rgba(60,40,20,0.20)" : "rgba(17,24,39,0.13)";
    ctx.shadowBlur = paper ? shadow * 2 : shadow * 4; ctx.shadowOffsetY = paper ? shadow * 0.8 : shadow * 1.6;
    ctx.fillStyle = fill;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, paper ? Math.min(r, 8) : r); ctx.fill();
    ctx.shadowColor = "transparent";
    if (!paper) { ctx.lineWidth = 1.5; ctx.strokeStyle = th.line; ctx.stroke(); }
    // A strip of tape holds bigger paper cards on.
    if (paper && shadow >= 10 && w > 220 && h > 160) {
      ctx.fillStyle = "rgba(255,244,214,0.78)";
      ctx.translate(x + w / 2, y + 4); ctx.rotate(-0.04);
      ctx.fillRect(-70, -22, 140, 44);
    }
  }
  ctx.restore();
}
function bar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, colour: string) {
  if (w <= 0) return;
  ctx.fillStyle = colour;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill();
}
/** Scales drawing around (cx, cy). */
function scaled(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, alpha: number, draw: () => void) {
  if (alpha <= 0.001 || s <= 0.001) return;
  ctx.save();
  ctx.globalAlpha *= clamp(alpha);
  ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-cx, -cy);
  draw();
  ctx.restore();
}

// ---------- the frame ----------
const TOP = 580; // the visual area runs from TOP to BOTTOM, under the caption
const BOTTOM = 1500;

/** The current beat at time t, and how far into it. Null during the end card. */
export function beatAt(ex: LoadedExplainer, t: number): { b: LoadedBeat; index: number; local: number } | null {
  for (const [index, b] of ex.beats.entries()) if (t < b.start + b.dur) return { b, index, local: Math.max(0, t - b.start) };
  return null;
}

export function drawExplainerFrame(ctx: CanvasRenderingContext2D, ex: LoadedExplainer, t: number, { spec, brand }: ExplainerInput) {
  const th = themeOf(withMoment(brand, spec));
  ctx.save();
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  const at = beatAt(ex, t);
  if (!at) { drawEndCard(ctx, ex, t - (ex.beats.at(-1) ? ex.beats.at(-1)!.start + ex.beats.at(-1)!.dur : 0), spec, brand, th); ctx.restore(); return; }

  drawBackground(ctx, t, th, brand);

  drawBrandLine(ctx, ex, brand, th);
  const hasBar = false; // the chapter bar is left out: it crowded the top of short videos
  if (hasBar) drawChapters(ctx, ex, at, spec, th);

  // Each beat's visual pops in and gently fades out in its last moments. A small punch-in on every
  // new phrase and a slow push keep the picture moving all the time.
  const out = clamp((at.b.dur - at.local) / 0.22);
  const chunk = at.b.chunks.reduce((c, start, i) => (at.local >= start ? i : c), 0);
  const punch = chunk > 0 ? 0.045 * (1 - easeOut(prog(at.local, at.b.chunks[chunk], 0.3))) : 0;
  const push = 1 + 0.025 * (at.local / Math.max(1, at.b.dur));
  ctx.save();
  ctx.globalAlpha = out;
  const cy = (TOP + BOTTOM) / 2;
  ctx.translate(EX_W / 2, cy); ctx.scale(push + punch, push + punch); ctx.translate(-EX_W / 2, -cy);
  if (at.b.layers?.length) drawScene(ctx, at.b.layers, at.local, th, at.b.sceneFit);
  else drawVisual(ctx, at.b, at.local, th, brand);
  ctx.restore();

  drawCaption(ctx, at.b, at.local, th, hasBar ? 440 : 360);
  // Progress along the bottom edge.
  bar(ctx, 0, EX_H - 14, EX_W * (t / ex.total), 14, th.accent);
  ctx.restore();
}

/** The style's background, moving slowly so the frame never sits still. */
function drawBackground(ctx: CanvasRenderingContext2D, t: number, th: Theme, brand: BrandProfile) {
  ctx.fillStyle = th.paper; ctx.fillRect(0, 0, EX_W, EX_H);
  const drift = (t * 12) % 48;
  const lines = (step: number, colour: string, width: number) => {
    ctx.strokeStyle = colour; ctx.lineWidth = width;
    ctx.beginPath();
    for (let x = 0; x <= EX_W; x += step) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, EX_H); }
    for (let y = -step + ((t * 10) % step); y <= EX_H; y += step) { ctx.moveTo(0, y + 0.5); ctx.lineTo(EX_W, y + 0.5); }
    ctx.stroke();
  };
  switch (th.style) {
    case "clean": lines(120, "rgba(17,17,17,0.035)", 2); break;
    case "tech": {
      lines(60, "rgba(255,255,255,0.045)", 1.5);
      const g = ctx.createRadialGradient(EX_W / 2, EX_H * 0.55, 100, EX_W / 2, EX_H * 0.55, EX_H * 0.7);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.55)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, EX_W, EX_H);
      break;
    }
    case "paper": lines(54, "rgba(70,110,160,0.13)", 2); break;
    case "punch": {
      ctx.fillStyle = inkOn(th.paper) === "#FFFFFF" ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.05)";
      for (let i = -EX_H; i < EX_W; i += 120) { ctx.beginPath(); ctx.moveTo(i + drift, 0); ctx.lineTo(i + 50 + drift, 0); ctx.lineTo(i + 50 + EX_H + drift, EX_H); ctx.lineTo(i + EX_H + drift, EX_H); ctx.fill(); }
      break;
    }
    default: {
      // The brand's texture: grid, dots (the default), diagonal lines or plain.
      const texture = brand.look?.texture ?? "dots";
      if (texture === "grid") lines(64, "rgba(17,17,17,0.06)", 2);
      else if (texture === "lines") {
        ctx.strokeStyle = "rgba(17,17,17,0.05)"; ctx.lineWidth = 3; ctx.beginPath();
        for (let i = -EX_H; i < EX_W; i += 56) { ctx.moveTo(i + drift, 0); ctx.lineTo(i + EX_H + drift, EX_H); }
        ctx.stroke();
      } else if (texture !== "none") {
        ctx.fillStyle = "rgba(17,17,17,0.07)";
        for (let y = -48 + drift; y < EX_H; y += 48) for (let x = 24; x < EX_W; x += 48) { ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill(); }
      }
    }
  }
}

function drawBrandLine(ctx: CanvasRenderingContext2D, ex: LoadedExplainer, brand: BrandProfile, th: Theme) {
  let x = 70;
  if (ex.logo) {
    const h = 64, w = Math.min(220, (ex.logo.naturalWidth / Math.max(1, ex.logo.naturalHeight)) * h);
    if (lum(th.paper) < 0.35) { ctx.fillStyle = "#FFFFFF"; ctx.beginPath(); ctx.roundRect(x - 18, 106, w + 36, h + 28, 22); ctx.fill(); x += 18; }
    ctx.drawImage(ex.logo, x, 120, w, h);
    x += w + 20;
  }
  ctx.font = `800 40px "${th.display}", sans-serif`; ctx.fillStyle = th.dark; ctx.textBaseline = "middle";
  if (!ex.logo) ctx.fillText(brand.name, x, 152);
  ctx.textBaseline = "alphabetic";
}

function drawChapters(ctx: CanvasRenderingContext2D, ex: LoadedExplainer, at: { b: LoadedBeat; index: number; local: number }, spec: PostSpec, th: Theme) {
  const chapters = spec.explainer.chapters;
  const x0 = 60, w = EX_W - 120, y = 236, h = 76, n = chapters.length, seg = w / n;
  const current = clamp(at.b.beat.chapter, 0, n - 1);
  // How far through the current chapter we are (by time across its beats).
  const inChapter = ex.beats.filter((b) => clamp(b.beat.chapter, 0, n - 1) === current);
  const from = inChapter[0]?.start ?? at.b.start;
  const to = inChapter.length ? inChapter.at(-1)!.start + inChapter.at(-1)!.dur : at.b.start + at.b.dur;
  const done = clamp((at.b.start + at.local - from) / Math.max(0.1, to - from));
  const r = Math.min(h / 2, 20 * th.round);
  // Finished chapters: filled dark (on a dark background, a dim version of the accent).
  const done_ = th.style === "tech" ? mix(th.accent, th.surface, 0.65) : th.dark;
  if (th.card === "hard") { ctx.fillStyle = th.line; ctx.beginPath(); ctx.roundRect(x0 + 8, y + 8, w, h, r); ctx.fill(); }
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x0, y, w, h, r); ctx.clip();
  ctx.fillStyle = th.surface; ctx.fillRect(x0, y, w, h);
  for (let i = 0; i < n; i++) {
    const sx = x0 + i * seg;
    if (i < current) { ctx.fillStyle = done_; ctx.fillRect(sx, y, seg, h); }
    if (i === current) {
      ctx.fillStyle = th.accent; ctx.fillRect(sx, y, seg, h);
      ctx.fillStyle = inkOn(th.accent); ctx.globalAlpha = 0.35; ctx.fillRect(sx, y + h - 10, seg * done, 10); ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
  ctx.lineWidth = th.card === "hard" ? 5 : 2; ctx.strokeStyle = th.card === "hard" || th.card === "line" ? th.line : "rgba(17,17,17,0.12)";
  ctx.beginPath(); ctx.roundRect(x0, y, w, h, r); ctx.stroke();
  for (let i = 1; i < n; i++) { ctx.beginPath(); ctx.moveTo(x0 + i * seg, y); ctx.lineTo(x0 + i * seg, y + h); ctx.stroke(); }
  for (let i = 0; i < n; i++) {
    const label = chapters[i].toUpperCase();
    const { size } = fit(ctx, label, 900, th.label, 32, seg - 24, 1, 16);
    ctx.font = `900 ${size}px "${th.label}", sans-serif`;
    ctx.fillStyle = i < current ? inkOn(done_) : i === current ? inkOn(th.accent) : inkOn(th.surface);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(label, x0 + i * seg + seg / 2, y + h / 2 + 2);
  }
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
}

/**
 * The voice-over written out along the top, word by word as it is said, a few words at a time.
 * Key words (the subtitle's starred words and numbers) sit on a highlight in the brand colour.
 */
function drawCaption(ctx: CanvasRenderingContext2D, b: LoadedBeat, local: number, th: Theme, cy: number) {
  if (!b.words.length) return;
  const chunk = b.chunks.reduce((c, start, i) => (local >= start - 0.02 ? i : c), 0);
  const words = b.words.filter((w) => w.chunk === chunk).map((w) => ({ ...w, text: th.caps ? w.text.toUpperCase() : w.text }));
  // Key words get room for their highlight only when it is a block behind them.
  const pad = th.caption === "box" || th.caption === "marker" ? 0.3 : 0;
  const font = (size: number, key: boolean) => `${key && th.caption === "italic" ? "italic " : ""}${key ? Math.min(900, th.weight + 100) : th.weight} ${size}px "${th.display}", sans-serif`;
  // Lay out the whole chunk so words don't move as the rest appear.
  let size = th.caps ? 74 : 84;
  const space = () => { ctx.font = font(size, false); return ctx.measureText(" ").width; };
  const width = (w: Word) => { ctx.font = font(size, w.key); return ctx.measureText(w.text).width + (w.key ? size * pad : 0); };
  const lineOf = (max: number) => {
    const lines: Word[][] = [[]]; let w = 0;
    for (const word of words) {
      const ww = width(word);
      if (lines.at(-1)!.length && w + space() + ww > max) { lines.push([]); w = 0; }
      w += (lines.at(-1)!.length ? space() : 0) + ww; lines.at(-1)!.push(word);
    }
    return lines;
  };
  let lines = lineOf(940);
  while (lines.length > 2 && size > 52) { size -= 6; lines = lineOf(940); }
  const lh = size * 1.28;
  ctx.textBaseline = "middle";
  lines.forEach((line, li) => {
    const widths = line.map(width);
    const full = widths.reduce((a, c) => a + c, 0) + space() * (line.length - 1);
    let x = th.align === "left" ? 70 : EX_W / 2 - full / 2;
    const y = cy + (li - (lines.length - 1) / 2) * lh;
    line.forEach((w, wi) => {
      const p = prog(local, w.at - 0.03, 0.14);
      if (p > 0) {
        const pop = th.pop(p);
        const sweep = easeOut(prog(local, w.at, 0.2));
        ctx.save();
        ctx.globalAlpha *= clamp(p * 2);
        ctx.translate(x + widths[wi] / 2, y + (1 - pop) * 24); ctx.scale(0.92 + 0.08 * pop, 0.92 + 0.08 * pop); ctx.translate(-(x + widths[wi] / 2), -y);
        ctx.font = font(size, w.key);
        let ink = th.dark, tx = x;
        if (w.key) {
          switch (th.caption) {
            case "box":
              // The highlight sweeps in behind the word.
              ctx.fillStyle = th.accent;
              ctx.beginPath(); ctx.roundRect(x, y - size * 0.62, widths[wi] * sweep, size * 1.22, size * 0.18 * Math.min(1.4, th.round)); ctx.fill();
              ink = inkOn(th.accent); tx = x + size * 0.15;
              break;
            case "marker": {
              // A slanted marker stroke, a little rough, drawn left to right.
              ctx.save();
              ctx.fillStyle = th.accent; ctx.globalAlpha *= 0.85;
              ctx.translate(x, y); ctx.rotate(-0.025);
              ctx.beginPath(); ctx.moveTo(-4, -size * 0.36); ctx.lineTo(widths[wi] * sweep + 2, -size * 0.44); ctx.lineTo(widths[wi] * sweep + 6, size * 0.42); ctx.lineTo(0, size * 0.48); ctx.closePath(); ctx.fill();
              ctx.restore();
              ink = inkOn(th.accent); tx = x + size * 0.15;
              break;
            }
            case "underline":
              ctx.fillStyle = th.accent;
              ctx.fillRect(x, y + size * 0.5, widths[wi] * sweep, Math.max(6, size * 0.1));
              break;
            case "colour": case "italic": ink = th.accent; break;
          }
        }
        ctx.fillStyle = ink;
        ctx.fillText(w.text, tx, y + size * 0.04);
        ctx.restore();
      }
      x += widths[wi] + space();
    });
  });
  ctx.textBaseline = "alphabetic";
}

// ---------- visuals ----------
function drawVisual(ctx: CanvasRenderingContext2D, lb: LoadedBeat, t: number, th: Theme, brand: BrandProfile) {
  const { beat, dur } = lb;
  const items = beat.items.slice(0, 3);
  const ap = (i: number) => lb.appear[i] ?? 0.15 + i * 0.3;
  switch ((beat.visual || "").trim().toLowerCase()) {
    case "cards": return drawCards(ctx, items, t, th, ap);
    case "stats": return drawStats(ctx, items, t, th, ap);
    case "checklist": return drawChecklist(ctx, items, t, th, ap);
    case "quote": return drawQuote(ctx, items[0]?.text || beat.subtitle.replace(/\*/g, ""), t, th);
    case "cta": return drawCta(ctx, items[0]?.text || "Get started", items[0]?.sub || brand.website, t, th);
    case "mockup": return drawPhone(ctx, beat, t, dur, th);
    default: return beat.mockup?.lines?.length ? drawPhone(ctx, beat, t, dur, th) : drawCards(ctx, items, t, th, ap);
  }
}

type Appear = (i: number) => number;

function drawCards(ctx: CanvasRenderingContext2D, items: Beat["items"], t: number, th: Theme, ap: Appear) {
  if (!items.length) return;
  const n = items.length, gap = 36, w = (EX_W - 120 - gap * (n - 1)) / n, h = n === 1 ? 560 : 600;
  const y = TOP + (BOTTOM - TOP - h) / 2;
  items.forEach((it, i) => {
    const p = th.pop(prog(t, ap(i), 0.45));
    const x = 60 + i * (w + gap);
    const fill = th.colours[i % th.colours.length];
    const ink = inkOn(fill);
    ctx.save();
    ctx.globalAlpha *= clamp(p * 1.6);
    ctx.translate(0, (1 - p) * 260);
    const lean = th.tilt ? ((i * 7 + 3) % 5 - 2) * th.tilt * 0.6 + (i - (n - 1) / 2) * th.tilt * 0.5 : (i - (n - 1) / 2) * 0.03;
    ctx.translate(x + w / 2, y + h / 2); ctx.rotate(lean * p); ctx.translate(-(x + w / 2), -(y + h / 2));
    card(ctx, x, y, w, h, fill, th);
    const box = Math.min(180, w * 0.55);
    if (th.card === "hard") card(ctx, x + w / 2 - box / 2, y + 50, box, box, th.iconBox, th, 26, 6);
    else { ctx.fillStyle = th.iconBox; ctx.beginPath(); ctx.roundRect(x + w / 2 - box / 2, y + 50, box, box, Math.min(box / 2, 26 * th.round)); ctx.fill(); }
    drawIcon(ctx, it.icon, x + w / 2, y + 50 + box / 2, box * 0.55, th.card === "hard" ? th.line : th.iconInk);
    const head = fit(ctx, it.text.toUpperCase(), 900, th.display, n === 1 ? 72 : 52, w - 50, 3, 24);
    ctx.font = `900 ${head.size}px "${th.display}", sans-serif`; ctx.fillStyle = ink; ctx.textAlign = "center"; ctx.textBaseline = "top";
    let ty = y + 90 + box;
    head.lines.forEach((l) => { ctx.fillText(l, x + w / 2, ty); ty += head.size * 1.1; });
    if (it.sub) {
      const hand = th.note !== th.body, scale = hand ? 1.3 : 1;
      const sub = fit(ctx, it.sub, hand ? 700 : 600, th.note, (n === 1 ? 44 : 32) * scale, w - 50, 3, 20);
      ctx.font = `${hand ? 700 : 600} ${sub.size}px "${th.note}", sans-serif`; ctx.globalAlpha *= 0.85;
      ty += 14;
      sub.lines.forEach((l) => { ctx.fillText(l, x + w / 2, ty); ty += sub.size * 1.25; });
    }
    ctx.restore();
  });
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
}

function countUp(text: string, p: number): string {
  const m = text.match(/^([^\d]*)([\d][\d,]*(?:\.\d+)?)(.*)$/);
  if (!m) return text;
  const target = Number(m[2].replace(/,/g, ""));
  const decimals = m[2].includes(".") ? m[2].split(".")[1].length : 0;
  const v = target * easeOut(p);
  const s = decimals ? v.toFixed(decimals) : Math.round(v).toLocaleString("en-GB");
  return `${m[1]}${m[2].includes(",") || decimals ? s : s.replace(/,/g, "")}${m[3]}`;
}

function drawStats(ctx: CanvasRenderingContext2D, items: Beat["items"], t: number, th: Theme, ap: Appear) {
  if (!items.length) return;
  const n = items.length, gap = 40, h = n === 1 ? 460 : (BOTTOM - TOP - gap * (n - 1)) / n;
  items.forEach((it, i) => {
    const y = TOP + (n === 1 ? (BOTTOM - TOP - h) / 2 : i * (h + gap));
    const p = th.pop(prog(t, ap(i), 0.45));
    const fill = i === 0 ? th.hero : th.surface;
    const ink = inkOn(fill);
    ctx.save();
    ctx.globalAlpha *= clamp(p * 1.6);
    ctx.translate((1 - p) * (i % 2 ? 700 : -700), 0);
    card(ctx, 60, y, EX_W - 130, h, fill, th);
    const num = countUp(it.text, prog(t, ap(i) + 0.1, 1.0));
    const size = n === 1 ? 220 : Math.min(150, h * 0.62);
    const big = fit(ctx, it.text, 900, th.display, size, 560, 1, 60);
    ctx.font = `900 ${big.size}px "${th.display}", sans-serif`; ctx.fillStyle = th.style === "tech" ? th.accent : ink; ctx.textBaseline = "middle";
    if (n === 1) {
      ctx.textAlign = "center";
      ctx.fillText(num, EX_W / 2, y + h * 0.42);
      const label = fit(ctx, it.sub.toUpperCase(), 800, th.label, 52, 820, 2, 26);
      ctx.font = `800 ${label.size}px "${th.label}", sans-serif`; ctx.fillStyle = ink;
      label.lines.forEach((l, li) => ctx.fillText(l, EX_W / 2, y + h * 0.78 + li * label.size * 1.2));
    } else {
      ctx.fillText(num, 110, y + h / 2 + 4);
      const label = fit(ctx, it.sub.toUpperCase(), 800, th.label, 44, 340, 3, 22);
      ctx.font = `800 ${label.size}px "${th.label}", sans-serif`; ctx.fillStyle = ink;
      const top = y + h / 2 - ((label.lines.length - 1) * label.size * 1.15) / 2;
      label.lines.forEach((l, li) => ctx.fillText(l, 640, top + li * label.size * 1.15));
    }
    ctx.restore();
  });
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
}

function tickBox(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, p: number, th: Theme) {
  card(ctx, x, y, s, s, p > 0 ? th.accent : th.style === "tech" ? th.paper : th.surface, th, 14, 5);
  if (p <= 0) return;
  ctx.save();
  ctx.strokeStyle = inkOn(th.accent); ctx.lineWidth = s * 0.13; ctx.lineCap = "round"; ctx.lineJoin = "round";
  const pts: [number, number][] = [[x + s * 0.22, y + s * 0.52], [x + s * 0.42, y + s * 0.72], [x + s * 0.8, y + s * 0.3]];
  const len1 = 0.4;
  ctx.beginPath(); ctx.moveTo(...pts[0]);
  const e = easeOut(p);
  if (e < len1) ctx.lineTo(pts[0][0] + (pts[1][0] - pts[0][0]) * (e / len1), pts[0][1] + (pts[1][1] - pts[0][1]) * (e / len1));
  else { ctx.lineTo(...pts[1]); const f = (e - len1) / (1 - len1); ctx.lineTo(pts[1][0] + (pts[2][0] - pts[1][0]) * f, pts[1][1] + (pts[2][1] - pts[1][1]) * f); }
  ctx.stroke();
  ctx.restore();
}

function drawChecklist(ctx: CanvasRenderingContext2D, items: Beat["items"], t: number, th: Theme, ap: Appear) {
  if (!items.length) return;
  const n = items.length, gap = 36, h = Math.min(220, (BOTTOM - TOP - gap * (n - 1)) / n);
  const top = TOP + (BOTTOM - TOP - (n * h + (n - 1) * gap)) / 2;
  items.forEach((it, i) => {
    const y = top + i * (h + gap);
    const start = ap(i);
    const p = th.pop(prog(t, start, 0.45));
    ctx.save();
    ctx.globalAlpha *= clamp(p * 1.6);
    ctx.translate((1 - p) * 500, 0);
    if (th.tilt) { ctx.translate(EX_W / 2, y + h / 2); ctx.rotate((i % 2 ? 1 : -1) * th.tilt * 0.4); ctx.translate(-EX_W / 2, -(y + h / 2)); }
    card(ctx, 60, y, EX_W - 130, h, th.surface, th);
    tickBox(ctx, 100, y + h / 2 - 55, 110, prog(t, start + 0.35, 0.35), th);
    const text = fit(ctx, it.text, 800, th.body, 54, EX_W - 400, 2, 28);
    ctx.font = `800 ${text.size}px "${th.body}", sans-serif`; ctx.fillStyle = inkOn(th.surface); ctx.textBaseline = "middle";
    const ty = y + h / 2 - ((text.lines.length - 1) * text.size * 1.15) / 2;
    text.lines.forEach((l, li) => ctx.fillText(l, 250, ty + li * text.size * 1.15));
    ctx.restore();
  });
  ctx.textBaseline = "alphabetic";
}

function drawQuote(ctx: CanvasRenderingContext2D, text: string, t: number, th: Theme) {
  const p = th.pop(prog(t, 0.15, 0.55));
  const body = fit(ctx, text.replace(/\*/g, ""), 900, th.display, 76, 820, 5, 34);
  const h = body.lines.length * body.size * 1.2 + 200, y = TOP + (BOTTOM - TOP - h) / 2;
  scaled(ctx, EX_W / 2, y + h / 2, 0.7 + 0.3 * p, p * 1.5, () => {
    card(ctx, 70, y, EX_W - 150, h, th.hero, th);
    ctx.font = `900 200px Georgia, serif`; ctx.fillStyle = th.style === "tech" ? th.accent : inkOn(th.hero); ctx.globalAlpha *= 0.35;
    ctx.fillText("“", 100, y + 170);
    ctx.globalAlpha /= 0.35; ctx.fillStyle = inkOn(th.hero);
    ctx.font = `900 ${body.size}px "${th.display}", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "top";
    body.lines.forEach((l, i) => ctx.fillText(l, EX_W / 2, y + 120 + i * body.size * 1.2));
  });
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
}

function drawCta(ctx: CanvasRenderingContext2D, text: string, sub: string, t: number, th: Theme) {
  const p = th.pop(prog(t, 0.15, 0.55));
  const pulse = 1 + Math.sin(Math.max(0, t - 0.8) * 5) * 0.025 * clamp(t - 0.8);
  const btn = fit(ctx, text.toUpperCase(), 900, th.display, 84, 760, 2, 40);
  const h = btn.lines.length * btn.size * 1.15 + 120, y = 760;
  scaled(ctx, EX_W / 2, y + h / 2, (0.6 + 0.4 * p) * pulse, p * 1.5, () => {
    const fill = th.style === "tech" ? th.accent : th.hero;
    card(ctx, 110, y, EX_W - 230, h, fill, th, h / 2.4, 14);
    ctx.font = `900 ${btn.size}px "${th.display}", sans-serif`; ctx.fillStyle = inkOn(fill); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    btn.lines.forEach((l, i) => ctx.fillText(l, EX_W / 2, y + 60 + btn.size * 0.55 + i * btn.size * 1.15));
  });
  // A hand cursor taps the button.
  const tap = prog(t, 0.9, 0.5);
  if (tap > 0) {
    const cx = EX_W / 2 + 220 - 120 * easeOut(tap), cy = y + h + 150 - 130 * easeOut(tap);
    ctx.save();
    if (tap >= 1) { ctx.strokeStyle = th.accent; ctx.lineWidth = 5; ctx.globalAlpha *= clamp(1 - (t - 1.4) * 1.5); ctx.beginPath(); ctx.arc(cx, cy, 30 + (t - 1.4) * 120, 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore();
    drawPointer(ctx, cx, cy, th);
  }
  if (sub) {
    const q = prog(t, 0.6, 0.4);
    ctx.save(); ctx.globalAlpha *= q;
    const s = fit(ctx, sub, 800, th.body, 52, 900, 2, 28);
    ctx.font = `800 ${s.size}px "${th.body}", sans-serif`; ctx.fillStyle = th.dark; ctx.textAlign = "center"; ctx.textBaseline = "top";
    s.lines.forEach((l, i) => ctx.fillText(l, EX_W / 2, 620 + i * s.size * 1.2));
    ctx.restore();
  }
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
}

function drawPointer(ctx: CanvasRenderingContext2D, x: number, y: number, th: Theme) {
  ctx.save();
  ctx.translate(x, y); ctx.scale(3.2, 3.2);
  const p = new Path2D("M0 0 L0 22 L6 17 L10 26 L14 24 L10 15 L18 15 Z");
  ctx.fillStyle = "#FFFFFF"; ctx.fill(p);
  ctx.strokeStyle = "#111111"; ctx.lineWidth = 1.8; ctx.lineJoin = "round"; ctx.stroke(p);
  ctx.restore();
}

// ---------- drawn phone screens ----------
const PH = { x: 240, y: 590, w: 600, h: 900 };

function drawPhone(ctx: CanvasRenderingContext2D, beat: Beat, t: number, dur: number, th: Theme) {
  const m = beat.mockup;
  const p = th.pop(prog(t, 0.05, 0.55));
  ctx.save();
  ctx.globalAlpha *= clamp(p * 1.6);
  ctx.translate(0, (1 - p) * 500);
  if (th.tilt) { ctx.translate(EX_W / 2, EX_H / 2); ctx.rotate(-th.tilt * 0.5); ctx.translate(-EX_W / 2, -EX_H / 2); }
  const { x, y, w, h } = PH;
  // Body, screen and notch. Inside the screen it's always an ordinary light app.
  card(ctx, x, y, w, h, th.frame, { ...th, round: 1 }, 70, 14);
  if (th.style === "tech") { ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x, y, w, h, 70); ctx.stroke(); }
  th = { ...th, dark: "#111111", line: "#111111", surface: "#FFFFFF" };
  const sx = x + 22, sy = y + 22, sw = w - 44, sh = h - 44;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(sx, sy, sw, sh, 52); ctx.clip();
  ctx.fillStyle = "#FFFFFF"; ctx.fillRect(sx, sy, sw, sh);
  // Title bar.
  ctx.fillStyle = th.primary; ctx.fillRect(sx, sy, sw, 150);
  ctx.fillStyle = "#111111"; ctx.beginPath(); ctx.roundRect(x + w / 2 - 70, sy + 14, 140, 34, 17); ctx.fill();
  const title = fit(ctx, m.title || "App", 800, th.display, 40, sw - 80, 1, 22);
  ctx.font = `800 ${title.size}px "${th.display}", sans-serif`; ctx.fillStyle = inkOn(th.primary); ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(title.lines[0] ?? "", sx + sw / 2, sy + 105);
  ctx.textAlign = "left";
  const area = { x: sx + 30, y: sy + 180, w: sw - 60, h: sh - 210 };
  const lines = (m.lines.length ? m.lines : beat.items.map((i) => i.text)).slice(0, 5);
  const screen = SCREENS[(m.screen || "").trim().toLowerCase()] ?? SCREENS.list;
  // Steps inside the screen are spread over the beat, so short beats still show every line.
  screen(ctx, area, lines, Math.max(0, t - 0.35), clamp((dur - 1.1) / Math.max(1, lines.length), 0.25, 0.75), th);
  ctx.restore();
  ctx.restore();
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
}

type Area = { x: number; y: number; w: number; h: number };
type Screen = (ctx: CanvasRenderingContext2D, a: Area, lines: string[], t: number, step: number, th: Theme) => void;
const GREY = "#EEF0F3";
const MID = "#C9CED6";

function textIn(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, weight: number, colour: string, family: string, chars = Infinity) {
  const f = fit(ctx, text, weight, family, size, maxW, 2, Math.min(size, 20));
  ctx.font = `${weight} ${f.size}px "${family}", sans-serif`; ctx.fillStyle = colour; ctx.textBaseline = "top";
  let left = chars;
  f.lines.forEach((l, i) => {
    if (left <= 0) return;
    ctx.fillText(l.slice(0, Math.max(0, left)), x, y + i * f.size * 1.2);
    left -= l.length + 1;
  });
  return f.lines.length * f.size * 1.2;
}


/** A stand-in photo: a soft colour field with hills and a sun, so a picture reads as a picture. */
function photo(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number, th: Theme, r = 18) {
  const tints = [th.primary, "#3EC1F3", "#7BD389", "#FFD23F", "#B58CFF", "#FF8FB1"];
  const base = tints[seed % tints.length], hill = tints[(seed + 2) % tints.length];
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.clip();
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, `${base}55`); g.addColorStop(1, `${base}AA`);
  ctx.fillStyle = "#FFFFFF"; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#FFFFFFCC"; ctx.beginPath(); ctx.arc(x + w * 0.74, y + h * 0.3, Math.min(w, h) * 0.12, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = `${hill}CC`;
  ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x, y + h * 0.72); ctx.quadraticCurveTo(x + w * 0.3, y + h * 0.45, x + w * 0.58, y + h * 0.75); ctx.lineTo(x + w * 0.58, y + h); ctx.fill();
  ctx.fillStyle = `${base}`;
  ctx.beginPath(); ctx.moveTo(x + w * 0.3, y + h); ctx.quadraticCurveTo(x + w * 0.7, y + h * 0.5, x + w, y + h * 0.68); ctx.lineTo(x + w, y + h); ctx.fill();
  ctx.restore();
}

/** Hearts that float up and fade, starting at `at`. */
function hearts(ctx: CanvasRenderingContext2D, x: number, y: number, t: number, at: number, th: Theme, n = 6) {
  for (let k = 0; k < n; k++) {
    const life = (t - at - k * 0.22) / 1.3;
    if (life <= 0 || life >= 1) continue;
    const hx = x + Math.sin(life * 6 + k) * 22 - k * 3, hy = y - life * 300;
    ctx.save(); ctx.globalAlpha *= 1 - life;
    ctx.fillStyle = k % 2 ? th.primary : "#FF4D6D";
    ctx.translate(hx, hy); ctx.scale(1.6 + (k % 3) * 0.4, 1.6 + (k % 3) * 0.4); ctx.translate(-12, -12);
    ctx.fill(new Path2D("M12 20s-7-4.4-9-8.6C1.6 8.2 3.6 5 6.8 5c2 0 3.3 1 4.2 2.4C11.9 6 13.2 5 15.2 5c3.2 0 5.2 3.2 3.8 6.4C19 15.6 12 20 12 20z"));
    ctx.restore();
  }
}

/** A filled heart that pops when liked. */
function likeHeart(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, p: number, th: Theme) {
  if (p <= 0) { drawIcon(ctx, "heart", x, y, size, th.dark); return; }
  const s = (size / 24) * (1 + 0.35 * Math.sin(Math.PI * clamp(p)));
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.translate(-12, -12.5);
  ctx.fillStyle = "#FF3B5C"; ctx.fill(new Path2D("M12 20s-7-4.4-9-8.6C1.6 8.2 3.6 5 6.8 5c2 0 3.3 1 4.2 2.4C11.9 6 13.2 5 15.2 5c3.2 0 5.2 3.2 3.8 6.4C19 15.6 12 20 12 20z"));
  ctx.restore();
}

const count = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K` : String(Math.round(n)));

const SOCIAL: Record<"video" | "feed" | "gallery" | "reel" | "composer", Screen> = {
  video(ctx, a, lines, t, step, th) {
    const vh = a.w * 0.62;
    photo(ctx, a.x, a.y, a.w, vh, 1, th);
    const tapAt = 0.5;
    const playing = t > tapAt + 0.15;
    if (!playing) {
      ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.beginPath(); ctx.roundRect(a.x, a.y, a.w, vh, 18); ctx.fill();
      const pb = easeBack(prog(t, 0, 0.35));
      scaled(ctx, a.x + a.w / 2, a.y + vh / 2, pb * (t > tapAt ? 0.9 : 1), 1, () => {
        ctx.fillStyle = "#FFFFFF"; ctx.beginPath(); ctx.arc(a.x + a.w / 2, a.y + vh / 2, 56, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = th.dark; ctx.beginPath(); ctx.moveTo(a.x + a.w / 2 - 16, a.y + vh / 2 - 26); ctx.lineTo(a.x + a.w / 2 + 28, a.y + vh / 2); ctx.lineTo(a.x + a.w / 2 - 16, a.y + vh / 2 + 26); ctx.fill();
      });
      drawPointer(ctx, a.x + a.w / 2 + 10 + 120 * (1 - easeOut(prog(t, 0, tapAt))), a.y + vh / 2 + 10 + 140 * (1 - easeOut(prog(t, 0, tapAt))), th);
    } else {
      // Playing: a slow zoom feel, the progress bar runs and a sound wave pulses.
      const pt = t - tapAt;
      for (let k = 0; k < 5; k++) { const bh = 12 + Math.abs(Math.sin(pt * 7 + k * 1.3)) * 34; bar(ctx, a.x + 24 + k * 16, a.y + vh - 30 - bh, 9, bh, "#FFFFFF"); }
      bar(ctx, a.x + 14, a.y + vh - 16, a.w - 28, 8, "rgba(255,255,255,0.5)");
      bar(ctx, a.x + 14, a.y + vh - 16, (a.w - 28) * clamp(pt / 4), 8, th.primary);
    }
    let y = a.y + vh + 24;
    y += textIn(ctx, lines[0] ?? "", a.x, y, a.w, 32, 800, th.dark, th.display) + 8;
    ctx.font = `600 24px "${th.body}", sans-serif`; ctx.fillStyle = "#6B7280"; ctx.textBaseline = "top";
    ctx.fillText(`${count(12400 * easeOut(prog(t, tapAt, 1.5)))} views`, a.x, y);
    const lk = prog(t, tapAt + 0.9, 0.4);
    likeHeart(ctx, a.x + a.w - 120, y + 12, 34, lk, th);
    ctx.fillStyle = th.dark; ctx.font = `700 24px "${th.body}", sans-serif`; ctx.fillText(count(840 * easeOut(lk) + (lk > 0 ? 1 : 0)), a.x + a.w - 92, y);
    hearts(ctx, a.x + a.w - 120, y, t, tapAt + 0.9, th, 4);
    y += 56;
    lines.slice(1, 4).forEach((l, i) => {
      const p = easeOut(prog(t, tapAt + 0.6 + i * step, 0.35));
      ctx.save(); ctx.globalAlpha *= p; ctx.translate(0, (1 - p) * 30);
      ctx.fillStyle = ["#3EC1F3", "#7BD389", "#FFD23F"][i % 3]; ctx.beginPath(); ctx.arc(a.x + 22, y + 22, 22, 0, Math.PI * 2); ctx.fill();
      textIn(ctx, l, a.x + 58, y + 6, a.w - 60, 24, 600, th.dark, th.body);
      ctx.restore();
      y += 62;
    });
  },
  feed(ctx, a, lines, t, step, th) {
    ctx.fillStyle = th.primary; ctx.beginPath(); ctx.arc(a.x + 28, a.y + 28, 28, 0, Math.PI * 2); ctx.fill();
    drawIcon(ctx, "person", a.x + 28, a.y + 28, 32, inkOn(th.primary));
    textIn(ctx, lines[0] ?? "", a.x + 72, a.y + 12, a.w - 120, 28, 800, th.dark, th.body);
    for (let d = 0; d < 3; d++) { ctx.fillStyle = th.dark; ctx.beginPath(); ctx.arc(a.x + a.w - 40 + d * 12, a.y + 28, 4, 0, Math.PI * 2); ctx.fill(); }
    const ph = a.w * 0.82, py = a.y + 72;
    const pin = easeOut(prog(t, 0, 0.4));
    ctx.save(); ctx.globalAlpha *= pin; photo(ctx, a.x, py, a.w, ph, 0, th, 14); ctx.restore();
    // Double-tap like: a big heart pops on the photo.
    const likeAt = 0.4 + step;
    const big = prog(t, likeAt, 0.7);
    if (big > 0 && big < 1) {
      const s = easeBack(clamp(big * 2.5)) * (1 - clamp((big - 0.6) / 0.4) * 0.2);
      ctx.save(); ctx.globalAlpha *= 1 - clamp((big - 0.6) / 0.4);
      ctx.translate(a.x + a.w / 2, py + ph / 2); ctx.scale(5 * s, 5 * s); ctx.translate(-12, -12.5);
      ctx.fillStyle = "#FFFFFF"; ctx.fill(new Path2D("M12 20s-7-4.4-9-8.6C1.6 8.2 3.6 5 6.8 5c2 0 3.3 1 4.2 2.4C11.9 6 13.2 5 15.2 5c3.2 0 5.2 3.2 3.8 6.4C19 15.6 12 20 12 20z"));
      ctx.restore();
    }
    let y = py + ph + 22;
    likeHeart(ctx, a.x + 22, y + 20, 40, prog(t, likeAt, 0.4), th);
    drawIcon(ctx, "comment", a.x + 92, y + 20, 38, th.dark);
    drawIcon(ctx, "send", a.x + 160, y + 20, 36, th.dark);
    ctx.font = `800 26px "${th.body}", sans-serif`; ctx.fillStyle = th.dark; ctx.textBaseline = "top";
    ctx.fillText(`${count(1180 * easeOut(prog(t, likeAt, 1.4)) + 24)} likes`, a.x, y + 52);
    y += 92;
    if (lines[1]) y += textIn(ctx, lines[1], a.x, y, a.w, 24, 600, th.dark, th.body) + 10;
    lines.slice(2, 4).forEach((l, i) => {
      const p = prog(t, likeAt + 0.4 + i * step, 0.3);
      ctx.save(); ctx.globalAlpha *= p;
      textIn(ctx, l, a.x, y, a.w, 22, 600, "#6B7280", th.body);
      ctx.restore();
      y += 40;
    });
  },
  gallery(ctx, a, lines, t, step, th) {
    const cols = 3, gap = 10, cell = (a.w - gap * (cols - 1)) / cols;
    const pick = 4;
    for (let i = 0; i < 9; i++) {
      const x = a.x + (i % cols) * (cell + gap), y = a.y + Math.floor(i / cols) * (cell + gap);
      const p = easeBack(prog(t, i * Math.min(0.12, step * 0.3), 0.35));
      scaled(ctx, x + cell / 2, y + cell / 2, p, 1, () => {
        photo(ctx, x, y, cell, cell, i, th, 12);
        if (i % 4 === 1) { ctx.fillStyle = "rgba(0,0,0,0.35)"; ctx.beginPath(); ctx.arc(x + cell / 2, y + cell / 2, 26, 0, Math.PI * 2); ctx.fill(); drawIcon(ctx, "play", x + cell / 2, y + cell / 2, 40, "#FFFFFF"); }
      });
      const sel = prog(t, 1.3 + (i === pick ? 0 : 9), 0.3);
      if (i === pick && sel > 0) {
        ctx.strokeStyle = th.primary; ctx.lineWidth = 8; ctx.beginPath(); ctx.roundRect(x + 4, y + 4, cell - 8, cell - 8, 10); ctx.stroke();
        scaled(ctx, x + cell - 26, y + 26, easeBack(sel), 1, () => {
          ctx.fillStyle = th.primary; ctx.beginPath(); ctx.arc(x + cell - 26, y + 26, 20, 0, Math.PI * 2); ctx.fill();
          drawIcon(ctx, "check", x + cell - 26, y + 26, 24, inkOn(th.primary));
        });
      }
    }
    if (t > 0.8 && t < 1.5) {
      const x = a.x + (pick % cols) * (cell + gap) + cell * 0.6, y = a.y + Math.floor(pick / cols) * (cell + gap) + cell * 0.6;
      drawPointer(ctx, x + 100 * (1 - easeOut(prog(t, 0.8, 0.45))), y + 120 * (1 - easeOut(prog(t, 0.8, 0.45))), th);
    }
    let y = a.y + 3 * (cell + gap) + 16;
    lines.slice(0, Math.max(1, Math.floor((a.y + a.h - y) / 64))).forEach((l, i) => {
      ctx.save(); ctx.globalAlpha *= prog(t, 0.6 + i * step * 0.6, 0.3);
      ctx.fillStyle = GREY; ctx.beginPath(); ctx.roundRect(a.x, y, a.w, 54, 14); ctx.fill();
      drawIcon(ctx, i === 0 ? "image" : i === 1 ? "video" : "sparkle", a.x + 30, y + 27, 28, th.primary);
      textIn(ctx, l, a.x + 60, y + 14, a.w - 70, 24, 700, th.dark, th.body);
      ctx.restore();
      y += 64;
    });
  },
  reel(ctx, a, lines, t, _step, th) {
    // Full-bleed vertical video under the title bar.
    const x = a.x - 30, y = a.y - 30, w = a.w + 60, h = a.h + 60;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    const z = 1 + t * 0.03;
    ctx.translate(x + w / 2, y + h / 2); ctx.scale(z, z); ctx.translate(-(x + w / 2), -(y + h / 2));
    photo(ctx, x, y, w, h, 3, th, 0);
    ctx.restore();
    const g = ctx.createLinearGradient(0, y + h * 0.5, 0, y + h);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.6)");
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    bar(ctx, x + 20, y + 16, w - 40, 6, "rgba(255,255,255,0.45)");
    bar(ctx, x + 20, y + 16, (w - 40) * clamp(t / 4), 6, "#FFFFFF");
    // Side buttons with counts.
    const sx = x + w - 60;
    const likeAt = 0.5;
    const items: [string, number][] = [["heart", 24800], ["comment", 1300], ["share", 3100]];
    items.forEach(([icon, n], i) => {
      const iy = y + h * 0.42 + i * 110;
      if (icon === "heart") likeHeart(ctx, sx, iy, 50, prog(t, likeAt, 0.4), th);
      else drawIcon(ctx, icon, sx, iy, 46, "#FFFFFF");
      if (icon === "heart" && t < likeAt) drawIcon(ctx, "heart", sx, iy, 50, "#FFFFFF");
      ctx.font = `800 22px "${th.body}", sans-serif`; ctx.fillStyle = "#FFFFFF"; ctx.textAlign = "center"; ctx.textBaseline = "top";
      ctx.fillText(count(n * easeOut(prog(t, 0.2, 2))), sx, iy + 32);
      ctx.textAlign = "left";
    });
    hearts(ctx, sx, y + h * 0.42, t, likeAt, th, 8);
    // Caption and sound line.
    ctx.fillStyle = th.primary; ctx.beginPath(); ctx.arc(x + 50, y + h - 170, 26, 0, Math.PI * 2); ctx.fill();
    drawIcon(ctx, "person", x + 50, y + h - 170, 30, inkOn(th.primary));
    textIn(ctx, lines[0] ?? "", x + 30, y + h - 128, w - 140, 26, 700, "#FFFFFF", th.body, Math.round(80 * prog(t, 0.3, 1.2)));
    if (lines[1]) {
      drawIcon(ctx, "music", x + 44, y + h - 46, 26, "#FFFFFF");
      textIn(ctx, lines[1], x + 66, y + h - 60, w - 180, 22, 600, "#FFFFFF", th.body);
    }
  },
  composer(ctx, a, lines, t, step, th) {
    const text = lines[0] ?? "";
    ctx.strokeStyle = MID; ctx.lineWidth = 4; ctx.beginPath(); ctx.roundRect(a.x, a.y, a.w, 170, 18); ctx.stroke();
    const chars = Math.round(text.length * prog(t, 0.1, Math.max(0.7, Math.min(1.6, text.length * 0.04))));
    textIn(ctx, text, a.x + 20, a.y + 20, a.w - 40, 28, 600, th.dark, th.body, chars);
    // The picture is attached.
    const att = easeBack(prog(t, 0.9, 0.4));
    scaled(ctx, a.x + 80, a.y + 280, att, 1, () => photo(ctx, a.x, a.y + 200, 160, 160, 2, th, 16));
    scaled(ctx, a.x + 260, a.y + 280, easeBack(prog(t, 1.05, 0.4)), 1, () => {
      photo(ctx, a.x + 180, a.y + 200, 160, 160, 4, th, 16);
      ctx.fillStyle = "rgba(0,0,0,0.35)"; ctx.beginPath(); ctx.arc(a.x + 260, a.y + 280, 26, 0, Math.PI * 2); ctx.fill();
      drawIcon(ctx, "play", a.x + 260, a.y + 280, 40, "#FFFFFF");
    });
    // Channels: generic round badges, ticked on.
    const ch = lines.slice(2, 5);
    const names = ch.length ? ch : ["Feed", "Stories", "Pages"];
    names.forEach((n, i) => {
      const cx = a.x + i * (a.w / 3), cy = a.y + 390;
      const on = prog(t, 1.2 + i * step * 0.5, 0.3);
      ctx.fillStyle = on > 0 ? th.primary : GREY; ctx.beginPath(); ctx.roundRect(cx, cy, a.w / 3 - 12, 56, 28); ctx.fill();
      const f = fit(ctx, n, 700, th.body, 22, a.w / 3 - 40, 1, 14);
      ctx.font = `700 ${f.size}px "${th.body}", sans-serif`; ctx.fillStyle = on > 0 ? inkOn(th.primary) : th.dark; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(f.lines[0] ?? "", cx + (a.w / 3 - 12) / 2, cy + 29);
      ctx.textAlign = "left";
    });
    const sy = a.y + 470;
    ctx.save(); ctx.globalAlpha *= prog(t, 1.5, 0.3);
    ctx.fillStyle = GREY; ctx.beginPath(); ctx.roundRect(a.x, sy, a.w, 60, 14); ctx.fill();
    drawIcon(ctx, "calendar", a.x + 32, sy + 30, 28, th.primary);
    textIn(ctx, lines[1] || "Tomorrow, 9:00", a.x + 62, sy + 16, a.w - 70, 24, 700, th.dark, th.body);
    ctx.restore();
    const at = 1.9;
    const press = prog(t, at, 0.3);
    const by = Math.min(sy + 80, a.y + a.h - 90);
    ctx.fillStyle = press >= 1 ? "#22A55B" : th.dark; ctx.beginPath(); ctx.roundRect(a.x, by, a.w, 80, 40); ctx.fill();
    ctx.font = `800 30px "${th.body}", sans-serif`; ctx.fillStyle = "#FFFFFF"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(press >= 1 ? "Scheduled ✓" : "Schedule post", a.x + a.w / 2, by + 42);
    ctx.textAlign = "left";
    if (t > at - 0.5 && t < at + 0.6) drawPointer(ctx, a.x + a.w * 0.78, by + 40 + 60 * (1 - easeOut(prog(t, at - 0.5, 0.45))), th);
  },
};

const SCREENS: Record<string, Screen> = {
  ...SOCIAL,
  chat(ctx, a, lines, t, step, th) {
    let y = a.y;
    lines.forEach((l, i) => {
      const at = i * step;
      const mine = i % 2 === 1;
      if (t < at) return;
      // Typing dots, then the message.
      const typing = t < at + Math.min(0.35, step * 0.5);
      ctx.font = `600 30px "${th.body}", sans-serif`;
      const wrapped = wrapText(ctx, l, a.w * 0.68 - 40);
      const bw = typing ? 130 : Math.max(...wrapped.map((x) => ctx.measureText(x).width)) + 44, bh = typing ? 64 : wrapped.length * 38 + 30;
      const bx = mine ? a.x + a.w - bw : a.x;
      const p = easeBack(prog(t, at, 0.3));
      scaled(ctx, mine ? bx + bw : bx, y + bh, p, 1, () => {
        ctx.fillStyle = mine ? th.primary : GREY;
        ctx.beginPath(); ctx.roundRect(bx, y, bw, bh, 26); ctx.fill();
        if (typing) {
          for (let d = 0; d < 3; d++) { ctx.fillStyle = mine ? inkOn(th.primary) : "#888"; ctx.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(t * 8 + d)); ctx.beginPath(); ctx.arc(bx + 38 + d * 28, y + 32, 8, 0, Math.PI * 2); ctx.fill(); }
          ctx.globalAlpha = 1;
        } else {
          ctx.fillStyle = mine ? inkOn(th.primary) : th.dark; ctx.textBaseline = "top";
          wrapped.forEach((x, k) => ctx.fillText(x, bx + 22, y + 16 + k * 38));
        }
      });
      y += bh + 26;
    });
  },
  form(ctx, a, lines, t, step, th) {
    let y = a.y;
    lines.forEach((l, i) => {
      const at = i * step * 0.8;
      const label = l.split(":")[0];
      const value = l.includes(":") ? l.split(":").slice(1).join(":").trim() : "";
      ctx.globalAlpha = clamp((t - at + 0.2) * 3);
      ctx.font = `700 26px "${th.body}", sans-serif`; ctx.fillStyle = "#6B7280"; ctx.textBaseline = "top";
      ctx.fillText(label, a.x, y);
      ctx.strokeStyle = t > at && t < at + 0.6 ? th.primary : MID; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.roundRect(a.x, y + 38, a.w, 70, 16); ctx.stroke();
      const fill = prog(t, at, 0.45);
      if (value) {
        ctx.font = `600 28px "${th.body}", sans-serif`; ctx.fillStyle = th.dark;
        ctx.fillText(value.slice(0, Math.round(value.length * fill)), a.x + 20, y + 58);
      } else bar(ctx, a.x + 20, y + 64, (a.w * 0.6) * fill, 18, MID);
      y += 136;
    });
    ctx.globalAlpha = 1;
    const at = lines.length * step * 0.8 + 0.1;
    const press = prog(t, at, 0.3);
    const by = Math.min(y + 10, a.y + a.h - 90);
    ctx.fillStyle = press >= 1 ? "#22A55B" : th.dark;
    ctx.beginPath(); ctx.roundRect(a.x, by, a.w, 86, 43); ctx.fill();
    ctx.font = `800 32px "${th.body}", sans-serif`; ctx.fillStyle = "#FFFFFF"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(press >= 1 ? "Done ✓" : "Submit", a.x + a.w / 2, by + 45);
    ctx.textAlign = "left";
    if (t > at - 0.5 && t < at + 0.6) drawPointer(ctx, a.x + a.w * 0.78, by + 40 + 60 * (1 - easeOut(prog(t, at - 0.5, 0.45))), th);
  },
  list(ctx, a, lines, t, step, th) {
    lines.forEach((l, i) => {
      const y = a.y + i * 130;
      const p = easeOut(prog(t, i * 0.18, 0.35));
      ctx.save(); ctx.globalAlpha *= p; ctx.translate((1 - p) * 120, 0);
      ctx.fillStyle = GREY; ctx.beginPath(); ctx.roundRect(a.x, y, a.w, 110, 22); ctx.fill();
      const done = prog(t, 0.4 + i * step * 0.8, 0.3);
      ctx.fillStyle = done > 0 ? th.primary : "#FFFFFF"; ctx.strokeStyle = done > 0 ? th.primary : MID; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(a.x + 55, y + 55, 26, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (done > 0) drawIcon(ctx, "check", a.x + 55, y + 55, 32 * easeBack(done), inkOn(th.primary));
      textIn(ctx, l, a.x + 105, y + 36, a.w - 125, 30, 700, done >= 1 ? "#6B7280" : th.dark, th.body);
      ctx.restore();
    });
  },
  dashboard(ctx, a, lines, t, _step, th) {
    const tiles = [lines[0], lines[1]].filter(Boolean);
    const tw = (a.w - 20) / 2;
    tiles.forEach((l, i) => {
      const x = a.x + i * (tw + 20);
      ctx.fillStyle = i === 0 ? th.primary : GREY; ctx.beginPath(); ctx.roundRect(x, a.y, tw, 150, 22); ctx.fill();
      textIn(ctx, l, x + 20, a.y + 20, tw - 40, 26, 700, i === 0 ? inkOn(th.primary) : th.dark, th.body);
      bar(ctx, x + 20, a.y + 104, (tw - 40) * easeOut(prog(t, 0.2 + i * 0.2, 0.8)), 20, i === 0 ? inkOn(th.primary) : th.dark);
    });
    // A bar chart that grows, with a trend line drawn over it.
    const cy = a.y + 190, ch = 300, n = 6, bw = (a.w - 40) / n;
    ctx.fillStyle = GREY; ctx.beginPath(); ctx.roundRect(a.x, cy, a.w, ch + 40, 22); ctx.fill();
    const heights = [0.35, 0.5, 0.42, 0.65, 0.78, 0.95];
    heights.forEach((hgt, i) => {
      const g = easeBack(prog(t, 0.3 + i * 0.1, 0.4));
      const bh = (ch - 40) * hgt * g;
      ctx.fillStyle = i === n - 1 ? th.primary : MID;
      ctx.beginPath(); ctx.roundRect(a.x + 20 + i * bw + 10, cy + ch - bh, bw - 20, bh, 10); ctx.fill();
    });
    const lp = easeOut(prog(t, 1, 0.8));
    ctx.strokeStyle = th.dark; ctx.lineWidth = 6; ctx.lineJoin = "round"; ctx.beginPath();
    heights.forEach((hgt, i) => { if (i / (n - 1) > lp) return; const px = a.x + 20 + i * bw + bw / 2, py = cy + ch - (ch - 40) * hgt - 24; if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
    ctx.stroke();
    lines.slice(2).forEach((l, i) => {
      const y = cy + ch + 70 + i * 60;
      ctx.globalAlpha = prog(t, 0.8 + i * 0.3, 0.3);
      ctx.fillStyle = i ? MID : th.primary; ctx.beginPath(); ctx.arc(a.x + 16, y + 16, 12, 0, Math.PI * 2); ctx.fill();
      textIn(ctx, l, a.x + 44, y, a.w - 50, 28, 700, th.dark, th.body);
      ctx.globalAlpha = 1;
    });
  },
  notification(ctx, a, lines, t, step, th) {
    // Lock-screen time, then notifications drop in from the top.
    ctx.font = `800 96px "${th.display}", sans-serif`; ctx.fillStyle = th.dark; ctx.textAlign = "center"; ctx.textBaseline = "top";
    ctx.fillText("9:41", a.x + a.w / 2, a.y - 10);
    ctx.textAlign = "left";
    lines.forEach((l, i) => {
      const p = easeBack(prog(t, 0.2 + i * step, 0.4));
      const y = a.y + 130 + i * 150 - (1 - p) * 200;
      ctx.save(); ctx.globalAlpha *= clamp(p * 2);
      ctx.fillStyle = GREY; ctx.beginPath(); ctx.roundRect(a.x - 10, y, a.w + 20, 130, 28); ctx.fill();
      ctx.fillStyle = th.primary; ctx.beginPath(); ctx.roundRect(a.x + 10, y + 25, 80, 80, 20); ctx.fill();
      drawIcon(ctx, "bell", a.x + 50, y + 65, 46, inkOn(th.primary));
      textIn(ctx, l, a.x + 110, y + 28, a.w - 130, 28, 700, th.dark, th.body);
      ctx.restore();
    });
  },
  inbox(ctx, a, lines, t, _step, th) {
    lines.forEach((l, i) => {
      const fresh = i === 0;
      const p = fresh ? easeBack(prog(t, 0.6, 0.45)) : 1;
      const y = a.y + i * 140;
      ctx.save(); ctx.globalAlpha *= clamp(p * 2); ctx.translate((1 - p) * -300, 0);
      ctx.fillStyle = fresh ? `${th.primary}22` : "#FFFFFF"; ctx.beginPath(); ctx.roundRect(a.x - 10, y, a.w + 20, 124, 20); ctx.fill();
      ctx.fillStyle = [th.primary, "#3EC1F3", "#7BD389", "#FFD23F"][i % 4]; ctx.beginPath(); ctx.arc(a.x + 40, y + 62, 36, 0, Math.PI * 2); ctx.fill();
      drawIcon(ctx, "person", a.x + 40, y + 62, 40, "#FFFFFF");
      textIn(ctx, l, a.x + 100, y + 22, a.w - 160, 28, fresh ? 800 : 600, th.dark, th.body);
      bar(ctx, a.x + 100, y + 88, a.w * 0.45, 14, MID);
      if (fresh) { ctx.fillStyle = th.primary; ctx.beginPath(); ctx.arc(a.x + a.w - 20, y + 62, 12, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
      ctx.fillStyle = GREY; ctx.fillRect(a.x, y + 130, a.w, 3);
    });
  },
  calendar(ctx, a, lines, t, step, th) {
    const cols = 7, cell = a.w / cols;
    ctx.font = `700 22px "${th.body}", sans-serif`; ctx.fillStyle = "#6B7280"; ctx.textAlign = "center"; ctx.textBaseline = "top";
    "MTWTFSS".split("").forEach((d, i) => ctx.fillText(d, a.x + i * cell + cell / 2, a.y));
    const picks = [9, 12, 16, 22];
    for (let d = 0; d < 28; d++) {
      const cx = a.x + (d % cols) * cell + cell / 2, cy = a.y + 60 + Math.floor(d / cols) * 70 + 25;
      const k = picks.indexOf(d);
      const on = k >= 0 && k < lines.length ? easeBack(prog(t, 0.3 + k * step * 0.8, 0.35)) : 0;
      if (on > 0) { ctx.fillStyle = th.primary; ctx.beginPath(); ctx.arc(cx, cy, 28 * on, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = on > 0.5 ? inkOn(th.primary) : th.dark; ctx.font = `700 24px "${th.body}", sans-serif`; ctx.textBaseline = "middle";
      ctx.fillText(String(d + 1), cx, cy);
    }
    ctx.textAlign = "left";
    lines.forEach((l, i) => {
      const y = a.y + 360 + i * 70;
      ctx.save(); ctx.globalAlpha *= prog(t, 0.45 + i * step * 0.8, 0.3);
      ctx.fillStyle = GREY; ctx.beginPath(); ctx.roundRect(a.x, y, a.w, 58, 14); ctx.fill();
      bar(ctx, a.x, y, 10, 58, th.primary);
      textIn(ctx, `${picks[i] + 1}  ${l}`, a.x + 26, y + 14, a.w - 40, 26, 700, th.dark, th.body);
      ctx.restore();
    });
  },
  checkout(ctx, a, lines, t, _step, th) {
    const rows = lines.slice(0, 3);
    rows.forEach((l, i) => {
      const y = a.y + i * 120;
      ctx.save(); ctx.globalAlpha *= prog(t, i * 0.25, 0.3);
      ctx.fillStyle = GREY; ctx.beginPath(); ctx.roundRect(a.x, y, 96, 96, 18); ctx.fill();
      drawIcon(ctx, "gift", a.x + 48, y + 48, 44, th.dark);
      textIn(ctx, l, a.x + 120, y + 14, a.w - 130, 28, 700, th.dark, th.body);
      bar(ctx, a.x + 120, y + 64, 120, 16, MID);
      ctx.restore();
    });
    const y = a.y + rows.length * 120 + 20;
    ctx.fillStyle = GREY; ctx.fillRect(a.x, y, a.w, 3);
    bar(ctx, a.x, y + 30, 140, 22, th.dark); bar(ctx, a.x + a.w - 160, y + 30, 160, 22, th.dark);
    const at = rows.length * 0.25 + 0.6;
    const press = prog(t, at, 0.3);
    const by = Math.min(y + 100, a.y + a.h - 90);
    ctx.fillStyle = press >= 1 ? "#22A55B" : th.primary; ctx.beginPath(); ctx.roundRect(a.x, by, a.w, 86, 43); ctx.fill();
    ctx.font = `800 32px "${th.body}", sans-serif`; ctx.fillStyle = press >= 1 ? "#FFFFFF" : inkOn(th.primary); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(press >= 1 ? "Paid ✓" : "Pay now", a.x + a.w / 2, by + 45);
    ctx.textAlign = "left";
    if (t > at - 0.5 && t < at + 0.6) drawPointer(ctx, a.x + a.w * 0.78, by + 40 + 60 * (1 - easeOut(prog(t, at - 0.5, 0.45))), th);
  },
  search(ctx, a, lines, t, _step, th) {
    const query = lines[0] ?? "";
    ctx.strokeStyle = th.dark; ctx.lineWidth = 4; ctx.fillStyle = GREY;
    ctx.beginPath(); ctx.roundRect(a.x, a.y, a.w, 86, 43); ctx.fill(); ctx.stroke();
    drawIcon(ctx, "search", a.x + 46, a.y + 43, 38, th.dark);
    const typed = Math.round(query.length * prog(t, 0, Math.max(0.6, query.length * 0.05)));
    ctx.font = `700 30px "${th.body}", sans-serif`; ctx.fillStyle = th.dark; ctx.textBaseline = "middle";
    const shown = query.slice(0, typed);
    ctx.fillText(shown, a.x + 84, a.y + 45);
    if (Math.floor(t * 3) % 2 === 0 && typed < query.length + 1) { const cw = ctx.measureText(shown).width; ctx.fillRect(a.x + 88 + cw, a.y + 25, 3, 40); }
    const at = Math.max(0.6, query.length * 0.05) + 0.1;
    lines.slice(1).forEach((l, i) => {
      const y = a.y + 120 + i * 150;
      const p = easeOut(prog(t, at + i * 0.2, 0.35));
      ctx.save(); ctx.globalAlpha *= p; ctx.translate(0, (1 - p) * 40);
      ctx.fillStyle = i === 0 ? `${th.primary}22` : GREY; ctx.beginPath(); ctx.roundRect(a.x, y, a.w, 130, 22); ctx.fill();
      ctx.fillStyle = i === 0 ? th.primary : MID; ctx.beginPath(); ctx.roundRect(a.x + 20, y + 20, 90, 90, 18); ctx.fill();
      textIn(ctx, l, a.x + 130, y + 26, a.w - 150, 28, 700, th.dark, th.body);
      bar(ctx, a.x + 130, y + 90, a.w * 0.35, 14, MID);
      ctx.restore();
    });
  },
  profile(ctx, a, lines, t, _step, th) {
    const p = easeBack(prog(t, 0, 0.45));
    scaled(ctx, a.x + a.w / 2, a.y + 90, p, 1, () => {
      ctx.fillStyle = th.primary; ctx.beginPath(); ctx.arc(a.x + a.w / 2, a.y + 90, 90, 0, Math.PI * 2); ctx.fill();
      drawIcon(ctx, "person", a.x + a.w / 2, a.y + 90, 100, inkOn(th.primary));
    });
    ctx.textAlign = "center";
    ctx.font = `800 36px "${th.display}", sans-serif`; ctx.fillStyle = th.dark; ctx.textBaseline = "top";
    ctx.fillText(lines[0] ?? "", a.x + a.w / 2, a.y + 200);
    [0, 1, 2].forEach((i) => {
      const cx = a.x + a.w * (i * 2 + 1) / 6;
      const v = Math.round([128, 4.9, 2400][i] * easeOut(prog(t, 0.3, 1)) * (i === 1 ? 10 : 1)) / (i === 1 ? 10 : 1);
      ctx.font = `900 34px "${th.display}", sans-serif`; ctx.fillStyle = th.dark;
      ctx.fillText(i === 2 ? v.toLocaleString("en-GB") : String(v), cx, a.y + 270);
      bar(ctx, cx - 40, a.y + 318, 80, 12, MID);
    });
    ctx.textAlign = "left";
    lines.slice(1).forEach((l, i) => {
      const y = a.y + 360 + i * 80;
      ctx.save(); ctx.globalAlpha *= prog(t, 0.5 + i * 0.3, 0.3);
      ctx.fillStyle = GREY; ctx.beginPath(); ctx.roundRect(a.x, y, a.w, 66, 33); ctx.fill();
      drawIcon(ctx, ["star", "check", "heart"][i % 3], a.x + 36, y + 33, 30, th.primary);
      textIn(ctx, l, a.x + 66, y + 18, a.w - 80, 26, 700, th.dark, th.body);
      ctx.restore();
    });
  },
};

// ---------- end card ----------
function drawEndCard(ctx: CanvasRenderingContext2D, ex: LoadedExplainer, local: number, spec: PostSpec, brand: BrandProfile, th: Theme) {
  ctx.fillStyle = th.end; ctx.fillRect(0, 0, EX_W, EX_H);
  const endInk = inkOn(th.end);
  const p = th.pop(prog(local, 0, 0.5));
  let y = 640;
  if (ex.logo) {
    const h = 180, w = Math.min(600, (ex.logo.naturalWidth / Math.max(1, ex.logo.naturalHeight)) * h);
    scaled(ctx, EX_W / 2, y + h / 2, p, p, () => {
      ctx.fillStyle = "#FFFFFF"; ctx.beginPath(); ctx.roundRect(EX_W / 2 - w / 2 - 40, y - 30, w + 80, h + 60, 36); ctx.fill();
      ctx.drawImage(ex.logo!, EX_W / 2 - w / 2, y, w, h);
    });
    y += 300;
  } else {
    const name = fit(ctx, brand.name, 900, th.display, 120, 900, 2, 50);
    scaled(ctx, EX_W / 2, y + 60, p, p, () => {
      ctx.font = `900 ${name.size}px "${th.display}", sans-serif`; ctx.fillStyle = endInk; ctx.textAlign = "center"; ctx.textBaseline = "top";
      name.lines.forEach((l, i) => ctx.fillText(l, EX_W / 2, y + i * name.size * 1.1));
    });
    y += 300;
  }
  const cta = spec.cta || spec.headline;
  if (cta) {
    const q = th.pop(prog(local, 0.3, 0.5));
    const c = fit(ctx, cta, 800, th.body, 64, 880, 3, 30);
    scaled(ctx, EX_W / 2, y + 60, 0.8 + 0.2 * q, q, () => {
      ctx.font = `800 ${c.size}px "${th.body}", sans-serif`; ctx.fillStyle = endInk; ctx.textAlign = "center"; ctx.textBaseline = "top";
      c.lines.forEach((l, i) => ctx.fillText(l, EX_W / 2, y + i * c.size * 1.2));
    });
    y += c.lines.length * c.size * 1.2 + 70;
  }
  if (brand.website) {
    const r = th.pop(prog(local, 0.55, 0.5));
    const site = brand.website.replace(/^https?:\/\//, "").replace(/\/$/, "");
    ctx.font = `800 52px "${th.display}", sans-serif`;
    const w = ctx.measureText(site).width + 90;
    scaled(ctx, EX_W / 2, y + 50, r, r, () => {
      const pill = th.end === th.primary ? "#FFFFFF" : th.accent;
      ctx.fillStyle = pill; ctx.beginPath(); ctx.roundRect(EX_W / 2 - w / 2, y, w, 100, 50); ctx.fill();
      ctx.fillStyle = inkOn(pill); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(site, EX_W / 2, y + 52);
    });
  }
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
}

// ---------- sound ----------
/**
 * The voice lines at their beats, the music bed, and sound effects drawn from the timeline: a
 * whoosh on every cut, a tick as each card or number lands, and a light pop on highlighted words.
 * All made here from tones and noise, so there are no sound files to fetch.
 */
export async function mixExplainer(ex: LoadedExplainer, sampleRate = 44100): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(ex.total * sampleRate), sampleRate);
  const fx = ctx.createGain(); fx.gain.value = 1; fx.connect(ctx.destination);
  const pop = (at: number, freq: number, level: number) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(freq, at); o.frequency.exponentialRampToValueAtTime(freq * 0.5, at + 0.12);
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(level, at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
    o.connect(g).connect(fx); o.start(at); o.stop(at + 0.16);
  };
  const noise = ctx.createBuffer(1, Math.ceil(sampleRate * 0.6), sampleRate);
  { const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  /** Filtered noise sweeping upwards: the swish of a cut. */
  const whoosh = (at: number, level: number) => {
    const src = ctx.createBufferSource(); src.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.Q.value = 1.4;
    f.frequency.setValueAtTime(500, at); f.frequency.exponentialRampToValueAtTime(4200, at + 0.28);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(level, at + 0.12); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
    src.connect(f).connect(g).connect(fx); src.start(at); src.stop(at + 0.34);
  };
  /** A short wooden tick for something landing. */
  const tick = (at: number, level: number) => {
    const src = ctx.createBufferSource(); src.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 2500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
    src.connect(f).connect(g).connect(fx); src.start(at); src.stop(at + 0.05);
    pop(at, 1400, level * 0.5);
  };
  if (ex.music) {
    // Music sits low under the voice, fading in and out.
    const src = ctx.createBufferSource(); src.buffer = ex.music; src.loop = true;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, 0); gain.gain.linearRampToValueAtTime(0.16, 0.8);
    gain.gain.setValueAtTime(0.16, Math.max(0.9, ex.total - 1.8)); gain.gain.linearRampToValueAtTime(0, ex.total);
    src.connect(gain).connect(ctx.destination); src.start(0);
  }
  for (const [i, b] of ex.beats.entries()) {
    if (i > 0) whoosh(Math.max(0, b.start - 0.12), 0.14);
    for (const at of b.appear) tick(b.start + at + 0.04, 0.12);
    if (!b.appear.length) pop(b.start + 0.15, 880, 0.07);
    for (const w of b.words) if (w.key) pop(b.start + w.at + 0.02, 1180, 0.045);
    if (b.voice) { const src = ctx.createBufferSource(); src.buffer = b.voice; src.connect(ctx.destination); src.start(b.start + VOICE_DELAY); }
  }
  const end = ex.beats.length ? ex.beats.at(-1)!.start + ex.beats.at(-1)!.dur : 0;
  whoosh(Math.max(0, end - 0.12), 0.14);
  pop(end + 0.1, 660, 0.1); pop(end + 0.22, 990, 0.08);
  return ctx.startRendering();
}

// ---------- export ----------
export async function exportExplainer(input: ExplainerInput, onProgress: (f: number) => void = () => {}) {
  const ex = await loadExplainer(input);
  return recordCanvas({
    width: EX_W, height: EX_H, seconds: ex.total,
    draw: (ctx, t) => drawExplainerFrame(ctx, ex, t, input),
    sound: (rate) => mixExplainer(ex, rate),
    onProgress,
  });
}

/** The explainer's cover for Instagram's grid: the first beat once its title and visual have landed (JPEG). */
export async function explainerCover(input: ExplainerInput): Promise<Blob> {
  const ex = await loadExplainer(input);
  const canvas = document.createElement("canvas");
  canvas.width = EX_W; canvas.height = EX_H;
  // The first beat once the hook has been said in full and its visual has landed.
  const first = ex.beats[0];
  drawExplainerFrame(canvas.getContext("2d")!, ex, first ? Math.max(0.9, Math.min(first.dur - 0.25, first.speech.end + 0.1)) : 1, input);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not make the cover."))), "image/jpeg", 0.9));
}
