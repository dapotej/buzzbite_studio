import "server-only";
import { neon } from "@neondatabase/serverless";
import { findFocus } from "./ai";
import type { Focus } from "./types";

// Every design crops photos to its own frame (a band, a split, a polaroid, a story). Cropping round
// the middle cuts off heads and products, so each photo carries the point to crop around: the
// centre of what must stay in view, found once by Claude and kept on the photo's media row.

const sql = () => neon(process.env.DATABASE_URL!);

/** The photo's focus, from its media row, or found now and saved there. Null if it can't be found. */
export async function ensureFocus(mediaId: string | null, url: string | null): Promise<Focus | null> {
  if (!url) return null;
  try {
    if (mediaId) {
      const [row] = await sql()`select focus from media where id = ${mediaId}`;
      if (row?.focus) return row.focus as Focus;
    }
    const focus = await findFocus(url);
    if (mediaId) await sql()`update media set focus = ${JSON.stringify(focus)}::jsonb where id = ${mediaId}`;
    return focus;
  } catch (e) {
    console.error("photo focus failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** CSS object-position for a photo with this focus (centre when unknown). */
export const focusPosition = (f: Focus | null | undefined) => (f ? `${f.x}% ${f.y}%` : undefined);
