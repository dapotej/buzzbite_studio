import { NextResponse } from "next/server";
import { isOurFile } from "@/lib/fileHosts";
import { assertBrandAllowed } from "@/lib/limits";
import { z } from "zod";
import { draftBrandProfile } from "@/lib/ai";
import { createBrand, recentLooks } from "@/lib/db";
import { handle } from "@/lib/http";
import { SiteError, describeSite, readWebsite, type SiteImport } from "@/lib/siteImport";
import { DEFAULT_LOOK, type BrandProfile } from "@/lib/types";

export const maxDuration = 120;

const Body = z.object({
  name: z.string().trim().min(1).max(80),
  source: z.string().max(60_000).default(""),
  website: z.string().trim().max(200).default(""),
  /** Brand guidelines or other materials uploaded during setup: PDFs and images. */
  files: z.array(z.url().refine(isOurFile, "Not a Buzzbite upload.")).max(6).default([]),
});

function blankProfile(name: string, website: string): BrandProfile {
  return {
    name, oneLiner: "", offerings: [], audience: [], pillars: [], series: [], voice: { traits: [], do: [], dont: [] },
    facts: [], ctas: [], hashtags: [], website, imageStyle: "",
    colors: { primary: "#2F5BEA", dark: "#15171C", light: "#F5F6F8", supporting: [] },
    fonts: { display: "Poppins", body: "Inter" }, look: DEFAULT_LOOK,
  };
}

/** Creates a brand. With enough source material, Claude drafts the profile. */
export const POST = handle(async (req: Request) => {
  const { name, source, website, files } = Body.parse(await req.json());
  await assertBrandAllowed(); // plan limit: brands
  // Read the website first: its words, colours, fonts and logo make setup much faster.
  let site: SiteImport | null = null;
  let siteNote = "";
  if (website) {
    try { site = await readWebsite(website); }
    catch (e) { siteNote = e instanceof SiteError ? e.message : "We couldn't read the website."; }
  }
  const text = [source, site ? describeSite(site) : website && `Website: ${website}`].filter(Boolean).join("\n\n");
  // Nothing to learn from: don't make an empty brand they then have to fill in by hand.
  if (!site && !files.length && (source ?? "").trim().length < 40) {
    return NextResponse.json({ error: `${siteNote || "We couldn't read that website."} Check the address, or describe the business in a few sentences under “Anything else?” and we'll work from that.` }, { status: 400 });
  }
  const documents = files.filter((u) => /\.pdf(\?|$)/i.test(u));
  const images = files.filter((u) => !documents.includes(u));
  const profile = text.trim().length > 120 || files.length
    ? { ...(await draftBrandProfile(name, text, { images, documents }, await recentLooks())), name, website: website || undefined } as BrandProfile
    : blankProfile(name, website);
  if (!profile.website) profile.website = website;
  const brand = await createBrand(profile, site?.logo ?? undefined);
  return NextResponse.json({ id: brand.id, site: site ? { pages: site.pages.length, logo: !!site.logo, fonts: site.fonts, url: site.url } : null, siteNote });
});
