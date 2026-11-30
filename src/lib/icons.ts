// Simple line icons (24×24, drawn with a stroke) for explainer cards. Paths use plain SVG syntax,
// so canvas draws them with Path2D.
export const ICONS = {
  document: "M6 2h9l5 5v15H6z M15 2v5h5 M9 13h8 M9 17h6",
  mail: "M3 5h18v14H3z M3 6l9 7 9-7",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c0-4 4-6 8-6s8 2 8 6",
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5 M16 4.5a3 3 0 0 1 0 6 M18 14.5c2.5.5 4 2.5 4 5.5",
  chart: "M4 20V10 M10 20V4 M16 20v-7 M22 20H2",
  check: "M4 12l5 5L20 6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 3",
  money: "M2 6h20v12H2z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M6 12h.01 M18 12h.01",
  calendar: "M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4",
  star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z",
  heart: "M12 20s-7-4.4-9-8.6C1.6 8.2 3.6 5 6.8 5c2 0 3.3 1 4.2 2.4C11.9 6 13.2 5 15.2 5c3.2 0 5.2 3.2 3.8 6.4C19 15.6 12 20 12 20z",
  phone: "M7 2h10v20H7z M11 18h2",
  chat: "M4 4h16v12H8l-4 4z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M21 21l-5-5",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l2 2H4z M10 21h4",
  cart: "M3 4h3l2 11h11l2-8H7 M10 20h.01 M17 20h.01",
  rocket: "M12 15l-3-3c1-5 4-8 10-9-1 6-4 9-9 10z M9 12l-4 1 2-4 M12 15l-1 4 4-2 M5 19l2-2",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 12l2 2 4-4",
  bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
  pin: "M12 21s-7-6-7-11a7 7 0 1 1 14 0c0 5-7 11-7 11z M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  camera: "M3 7h4l2-3h6l2 3h4v13H3z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  play: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M10 8.5v7l6-3.5z",
  briefcase: "M3 7h18v13H3z M8 7V4h8v3 M3 13h18",
  home: "M3 11l9-8 9 8 M5 10v10h14V10 M10 20v-6h4v6",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M4.9 4.9l2.1 2.1 M17 17l2.1 2.1 M4.9 19.1L7 17 M17 7l2.1-2.1",
  trend: "M3 17l6-6 4 4 8-8 M15 7h6v6",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 12h.01",
  gift: "M3 8h18v4H3z M5 12v9h14v-9 M12 8v13 M12 8C10 4 6 4 6 6.5S10 8 12 8z M12 8c2-4 6-4 6-1.5S14 8 12 8z",
  lock: "M5 11h14v10H5z M8 11V7a4 4 0 1 1 8 0v4",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z",
  image: "M3 4h18v16H3z M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M21 16l-5-5-9 9",
  video: "M3 6h13v12H3z M16 10l5-3v10l-5-3",
  share: "M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M8.6 13.5l6.8 4 M15.4 6.5l-6.8 4",
  comment: "M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z",
  thumbsup: "M7 10v11H3V10z M7 10l4-8c1.7 0 3 1.3 3 3v4h5.5a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18.1 21H7",
  music: "M9 18V5l12-2v13 M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  sparkle: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z M19 3v4 M17 5h4",
  send: "M22 2L11 13 M22 2l-7 20-4-9-9-4z",
} as const;
export type IconName = keyof typeof ICONS;

/** Draws an icon centred at (x, y), `size` pixels across. */
export function drawIcon(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, size: number, colour: string) {
  const d = ICONS[name as IconName] ?? ICONS.star;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = colour; ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.stroke(new Path2D(d));
  ctx.restore();
}
