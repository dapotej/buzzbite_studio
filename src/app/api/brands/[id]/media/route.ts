import { after, NextResponse } from "next/server";
import { isOurFile } from "@/lib/fileHosts";
import { z } from "zod";
import { describeUpload } from "@/lib/ai";
import { getBrand, insertMedia, mediaLibrary, setMediaDescription } from "@/lib/db";
import { handle, notFound } from "@/lib/http";

const blobUrl = z.url().refine(isOurFile, "Not a Buzzbite upload.");
const Body = z.object({
  url: blobUrl,
  kind: z.enum(["image", "video"]),
  description: z.string().trim().max(500).default(""),
  /** A still from the clip, taken in the browser, for the cover and for describing it. */
  poster_url: blobUrl.optional(),
});

export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return NextResponse.json(await mediaLibrary(id));
});

export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const brand = await getBrand(id);
  if (!brand) return notFound();
  const b = Body.parse(await req.json());
  const media = await insertMedia({ brand_id: id, kind: b.kind, status: "ready", source: "upload", url: b.url, description: b.description, poster_url: b.poster_url ?? null });
  // Claude looks at the upload so the planner knows what is in it. The file name stays until it answers.
  const look = b.kind === "image" ? b.url : b.poster_url;
  if (look) {
    after(async () => {
      try {
        await setMediaDescription(media.id, await describeUpload(brand.profile, look, b.kind, b.description));
      } catch (e) {
        console.error("describe upload failed:", e instanceof Error ? e.message : e);
      }
    });
  }
  return NextResponse.json({ ...media, usedBy: null, older: false });
});

/** Deletes the given older versions (AI files no post uses any more). */
export const DELETE = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!(await getBrand(id))) return notFound();
  const { ids } = z.object({ ids: z.array(z.uuid()).max(200) }).parse(await req.json());
  const { deleteFiles } = await import("@/lib/files");
  const { deleteMedia } = await import("@/lib/db");
  const library = await mediaLibrary(id);
  const removable = new Set(library.filter((m) => m.older).map((m) => m.id));
  let deleted = 0;
  for (const mid of ids) {
    if (!removable.has(mid)) continue;
    const row = await deleteMedia(mid);
    if (row?.url) await deleteFiles([row.url]).catch(() => undefined);
    deleted++;
  }
  return NextResponse.json({ deleted });
});
