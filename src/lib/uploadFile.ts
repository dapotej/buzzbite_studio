import { upload } from "@vercel/blob/client";

// Uploads a file from the browser straight to storage. The server checks the path and hands back a
// short-lived signed address on Cloudflare R2; before R2 is set up it falls back to Vercel Blob.

type Opts = { contentType?: string; onProgress?: (percentage: number) => void };

export async function uploadFile(pathname: string, file: Blob, opts: Opts = {}): Promise<{ url: string }> {
  const contentType = opts.contentType || file.type || "application/octet-stream";
  const res = await fetch("/api/media/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "r2.sign", pathname, contentType, size: file.size }),
  });
  const viaBlob = () =>
    upload(pathname, file, {
      access: "public", handleUploadUrl: "/api/media/upload", contentType,
      multipart: file.size > 50 * 1024 * 1024,
      onUploadProgress: opts.onProgress ? (p) => opts.onProgress!(p.percentage) : undefined,
    });
  if (res.status === 409) return viaBlob();
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Upload refused.");
  const { uploadUrl, url } = body as { uploadUrl: string; url: string };
  const sent = await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl);
    xhr.setRequestHeader("content-type", contentType);
    if (opts.onProgress) xhr.upload.onprogress = (e) => { if (e.lengthComputable) opts.onProgress!(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}).`)));
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    xhr.send(file);
  }).then(() => true, (e) => { console.warn("R2 upload failed, using Vercel Blob:", e); return false; });
  return sent ? { url } : viaBlob();
}
