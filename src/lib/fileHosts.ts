// Where Buzzbite keeps the files it makes and people upload: Cloudflare R2 (media.buzzbite.io) and,
// for files from before the move, Vercel Blob. Shared by the browser and the server.

export const MEDIA_HOST = "media.buzzbite.io";
const OLD_BLOB = ".public.blob.vercel-storage.com";

/** Whether a URL is one of Buzzbite's own stored files (so it is safe to fetch, post or keep). */
export function isOurFile(u: string): boolean {
  try {
    const host = new URL(u).hostname;
    return host === MEDIA_HOST || host.endsWith(OLD_BLOB);
  } catch {
    return false;
  }
}
