import "server-only";
import { AwsClient } from "aws4fetch";
import { del as blobDel, list as blobList, put as blobPut } from "@vercel/blob";
import { MEDIA_HOST } from "./fileHosts";

// Stored files: photos, clips, voices, uploads and the finished files made for posting.
// New files go to Cloudflare R2 (served from media.buzzbite.io) when it is set up; files from before
// the move stay readable on Vercel Blob until they are copied across.

// Trimmed: a space or line break pasted with a key makes R2 refuse every request.
const v = (name: string) => (process.env[name] ?? "").trim();
const env = () => ({
  account: v("R2_ACCOUNT_ID"),
  key: v("R2_ACCESS_KEY_ID"),
  secret: v("R2_SECRET_ACCESS_KEY"),
  bucket: v("R2_BUCKET"),
  publicUrl: (v("R2_PUBLIC_URL") || `https://${MEDIA_HOST}`).replace(/\/+$/, ""),
});

/** What each R2 setting looks like (length and shape only, never the value). */
function describeSettings(): string[] {
  const e = env();
  const hex = (x: string, n: number) => x.length === n && /^[0-9a-f]+$/.test(x);
  const raw = (name: string) => process.env[name] ?? "";
  const out = [
    `Account ID: ${e.account.length} characters${hex(e.account, 32) ? " (looks right)" : " — should be 32 letters/numbers (0-9, a-f), from the R2 overview page"}`,
    `Access Key ID: ${e.key.length} characters${hex(e.key, 32) ? " (looks right)" : " — should be 32 letters/numbers"}`,
    `Secret Access Key: ${e.secret.length} characters${hex(e.secret, 64) ? " (looks right)" : " — should be 64 letters/numbers"}`,
    `Bucket: ${e.bucket === "buzzbite-media" ? "buzzbite-media (looks right)" : `"${e.bucket}" — expected buzzbite-media`}`,
  ];
  for (const n of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"]) if (raw(n) !== raw(n).trim()) out.push(`${n} had spaces or a line break around it (ignored now).`);
  return out;
}

export const r2Configured = () => { const e = env(); return !!(e.account && e.key && e.secret && e.bucket); };

let client: AwsClient | null = null;
const r2 = () => (client ??= new AwsClient({ accessKeyId: env().key, secretAccessKey: env().secret, service: "s3", region: "auto" }));
const objectUrl = (key: string) => `https://${env().account}.r2.cloudflarestorage.com/${env().bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
export const publicUrl = (key: string) => `${env().publicUrl}/${key.split("/").map(encodeURIComponent).join("/")}`;

/** A storage key with a short random part before the extension, so names never collide or get guessed. */
export function uniqueKey(path: string): string {
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  const m = /^(.*?)(\.[A-Za-z0-9]{1,5})?$/.exec(path)!;
  return `${m[1]}-${rand}${m[2] ?? ""}`;
}

type Body = Buffer | Uint8Array | ArrayBuffer | Blob | ReadableStream<Uint8Array>;

/** Saves a file and returns its public URL. */
export async function putFile(path: string, body: Body, contentType: string, opts: { exactKey?: boolean } = {}): Promise<string> {
  if (!r2Configured()) {
    const b = await blobPut(path, body as never, { access: "public", contentType, addRandomSuffix: !opts.exactKey });
    return b.url;
  }
  const key = opts.exactKey ? path : uniqueKey(path);
  // Read the whole file first and send it as bytes, so R2 gets its size (Content-Length); a streamed
  // body goes out without one and R2 refuses it.
  const data = new Uint8Array(body instanceof Uint8Array ? body : await new Response(body as BodyInit).arrayBuffer());
  const signed = await r2().sign(objectUrl(key), { method: "PUT", headers: { "content-type": contentType, "cache-control": "public, max-age=31536000, immutable" } });
  const res = await fetch(signed.url, { method: "PUT", headers: signed.headers, body: data, cache: "no-store" });
  if (res.ok) return publicUrl(key);
  const why = `R2 upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`;
  if (opts.exactKey) throw new Error(why);
  // Never lose a finished photo or clip over a storage problem: keep it on Vercel Blob instead.
  console.error(`${why}; saved to Vercel Blob instead`);
  return (await blobPut(path, data as never, { access: "public", contentType, addRandomSuffix: true })).url;
}

/** A signed address the browser can upload one file to for the next 15 minutes. */
export async function signedUpload(path: string, contentType: string): Promise<{ uploadUrl: string; url: string }> {
  const key = uniqueKey(path);
  const signed = await r2().sign(new Request(`${objectUrl(key)}?X-Amz-Expires=900`, { method: "PUT", headers: { "content-type": contentType } }), { aws: { signQuery: true } });
  return { uploadUrl: signed.url, url: publicUrl(key) };
}

/** Whether a file with this key is already in the bucket. */
export async function r2Has(key: string): Promise<boolean> {
  const res = await r2().fetch(objectUrl(key), { method: "HEAD" });
  return res.ok;
}

export const r2PublicBase = () => env().publicUrl;

const keyOf = (url: string) => decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ""));

/** Deletes stored files, wherever they live. Unknown URLs are ignored. */
export async function deleteFiles(urls: string[]): Promise<void> {
  const old = urls.filter((u) => /\.public\.blob\.vercel-storage\.com\//.test(u));
  const ours = r2Configured() ? urls.filter((u) => u.startsWith(env().publicUrl + "/")) : [];
  for (let i = 0; i < old.length; i += 100) await blobDel(old.slice(i, i + 100));
  for (const u of ours) {
    const res = await r2().fetch(objectUrl(keyOf(u)), { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new Error(`R2 delete failed (${res.status})`);
  }
}

export type StoredFile = { url: string; pathname: string; size: number; uploadedAt: Date; store: "r2" | "blob" };

/** Every stored file in R2 (when set up) and in the old Blob store. */
export async function listFiles(): Promise<StoredFile[]> {
  const out: StoredFile[] = [];
  let cursor: string | undefined;
  do {
    const page = await blobList({ cursor, limit: 1000 });
    out.push(...page.blobs.map((b) => ({ url: b.url, pathname: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt), store: "blob" as const })));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  if (!r2Configured()) return out;
  let token: string | undefined;
  do {
    const q = new URLSearchParams({ "list-type": "2", "max-keys": "1000" });
    if (token) q.set("continuation-token", token);
    const res = await r2().fetch(`https://${env().account}.r2.cloudflarestorage.com/${env().bucket}?${q}`);
    if (!res.ok) throw new Error(`R2 list failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const xml = await res.text();
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const tag = (t: string) => new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(m[1])?.[1] ?? "";
      const key = tag("Key").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
      out.push({ url: publicUrl(key), pathname: key, size: Number(tag("Size")), uploadedAt: new Date(tag("LastModified")), store: "r2" });
    }
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1] : undefined;
  } while (token);
  return out;
}

/** Checks R2 end to end: write, read back through media.buzzbite.io, delete. */
export async function testR2(): Promise<{ ok: boolean; steps: string[] }> {
  const steps: string[] = [];
  if (!r2Configured()) return { ok: false, steps: ["R2 settings are missing in Vercel."] };
  steps.push(...describeSettings());
  const key = `_check/${Date.now()}.txt`;
  try {
    await putFile(key, Buffer.from("ok"), "text/plain", { exactKey: true });
    steps.push("Saved a test file to the bucket.");
    const read = await fetch(publicUrl(key), { headers: { origin: "https://app.buzzbite.io" }, cache: "no-store" });
    if (!read.ok) throw new Error(`${env().publicUrl} could not serve it (${read.status}). Check the bucket's custom domain.`);
    steps.push(`Read it back from ${env().publicUrl}.`);
    if (!read.headers.get("access-control-allow-origin")) steps.push("Warning: no CORS header on the reply. Check the bucket's CORS policy allows https://app.buzzbite.io.");
    else steps.push("CORS allows the app.");
    await deleteFiles([publicUrl(key)]);
    steps.push("Deleted the test file.");
    return { ok: true, steps };
  } catch (e) {
    steps.push(e instanceof Error ? e.message : String(e));
    return { ok: false, steps };
  }
}
