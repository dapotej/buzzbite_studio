import { NextResponse } from "next/server";
import { listBrands, listPostsByStatus } from "@/lib/db";
import { handle } from "@/lib/http";

/**
 * Approved posts in the signed-in workspace still waiting for their image or video. Any open
 * Buzzbite page makes them (see FilePreparer) and uploads them; the post is then scheduled.
 */
export const GET = handle(async () => {
  const out = [];
  for (const brand of await listBrands()) {
    if (!brand.social.accounts.length) continue;
    const posts = (await listPostsByStatus(brand.id, ["approved"])).filter((p) => p.publishing.state === "preparing" && !p.publishing.error);
    for (const post of posts) out.push({ brand, post });
  }
  // build: a tab running older code stands down rather than make files with it.
  return NextResponse.json({ items: out, build: process.env.BUZZBITE_BUILD ?? "" });
});
