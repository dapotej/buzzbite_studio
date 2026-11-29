import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/accounts";
import { getBrand } from "@/lib/db";

// Issues short-lived tokens so the browser can upload photos and clips straight to Vercel Blob.
// The middleware has already checked the session cookie.
export async function POST(req: Request) {
  const body = (await req.json()) as HandleUploadBody;
  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        const m = /^brands\/([0-9a-f-]{36})\//.exec(pathname);
        const setup = /^setup\/([0-9a-f-]{36})\//.exec(pathname);
        if (setup) {
          // Brand guidelines uploaded in setup, before the brand exists: the workspace's own folder only.
          const s = await requireSession();
          if (s.workspace.id !== setup[1]) throw new Error("Invalid upload path.");
        } else if (!m || !(await getBrand(m[1]))) throw new Error("Invalid upload path.");
        return {
          allowedContentTypes: ["image/png", "image/jpeg", "image/webp", "video/mp4", "video/quicktime", "video/x-m4v", "video/webm", "application/pdf", "audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg"],
          maximumSizeInBytes: 200 * 1024 * 1024,
          addRandomSuffix: true,
        };
      },
    });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Upload refused." }, { status: 400 });
  }
}
