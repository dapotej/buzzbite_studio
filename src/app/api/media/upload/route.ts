import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/accounts";
import { getBrand } from "@/lib/db";
import { r2Configured, signedUpload } from "@/lib/files";

// Lets the browser upload photos, clips and finished post files straight to storage: a signed
// Cloudflare R2 address, or (before R2 is set up) a Vercel Blob token.
// The middleware has already checked the session cookie.

const TYPES = ["image/png", "image/jpeg", "image/webp", "video/mp4", "video/quicktime", "video/x-m4v", "video/webm", "application/pdf", "audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg"];
const MAX = 200 * 1024 * 1024;

/** Only a brand's own folder, or in setup the workspace's own folder. */
async function checkPath(pathname: string) {
  if (pathname.includes("..")) throw new Error("Invalid upload path.");
  const m = /^brands\/([0-9a-f-]{36})\//.exec(pathname);
  const setup = /^setup\/([0-9a-f-]{36})\//.exec(pathname);
  if (setup) {
    const s = await requireSession();
    if (s.workspace.id !== setup[1]) throw new Error("Invalid upload path.");
  } else if (!m || !(await getBrand(m[1]))) throw new Error("Invalid upload path.");
}

export async function POST(req: Request) {
  const body = (await req.json()) as HandleUploadBody | { type: "r2.sign"; pathname: string; contentType: string; size: number };
  try {
    if (body.type === "r2.sign") {
      if (!r2Configured()) return NextResponse.json({ error: "R2 is not set up." }, { status: 409 });
      await checkPath(String(body.pathname));
      if (!TYPES.includes(body.contentType)) throw new Error("That file type can't be uploaded.");
      if (!(body.size > 0 && body.size <= MAX)) throw new Error("Files can be up to 200 MB.");
      return NextResponse.json(await signedUpload(body.pathname, body.contentType));
    }
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        await checkPath(pathname);
        return { allowedContentTypes: TYPES, maximumSizeInBytes: MAX, addRandomSuffix: true };
      },
    });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Upload refused." }, { status: 400 });
  }
}
