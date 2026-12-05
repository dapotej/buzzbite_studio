import "server-only";
import { neon } from "@neondatabase/serverless";
import { deleteFiles, listFiles, r2Configured, r2Has, putFile, r2PublicBase } from "./files";

// Keeps file storage small and moves old files from Vercel Blob to Cloudflare R2.
// Clean-up removes: model-lab tests; the finished files made for posting once the post has gone out
// (the platforms keep their own copy); and anything nothing in the database points at any more, once
// it is a day old so a file being saved right now is never caught.

const sql = () => neon(process.env.DATABASE_URL!);
const OLD_HOST = /https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//;
const FILE_URL = /https:\/\/(?:[a-z0-9]+\.public\.blob\.vercel-storage\.com|media\.buzzbite\.io)\/[^\s"'\\)]+/g;
const DAY = 86400_000;

export type StorageReport = {
  files: number; bytes: number;
  blob: { files: number; bytes: number };
  remove: { files: number; bytes: number; lab: number; posted: number; unused: number };
  deleted?: number; error?: string;
};

const tables = async () => ((await sql()`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as { table_name: string }[]).map((t) => t.table_name);

/** Every stored-file URL any row in the database mentions. */
async function referencedUrls(): Promise<Set<string>> {
  const urls = new Set<string>();
  for (const t of await tables()) {
    const rows = (await sql().query(`select t::text as row from "${t}" t`)) as { row: string }[];
    for (const { row } of rows) for (const m of row.matchAll(FILE_URL)) urls.add(m[0].replace(/[.,]+$/, ""));
  }
  return urls;
}

/** Works out what can go and, with apply, deletes it. */
export async function cleanStorage(apply: boolean): Promise<StorageReport> {
  const files = await listFiles();
  const used = await referencedUrls();
  const posts = (await sql()`select id, status from posts`) as { id: string; status: string }[];
  const posted = new Set(posts.filter((p) => p.status === "posted").map((p) => p.id));
  const waiting = new Set(posts.filter((p) => p.status === "approved").map((p) => p.id));
  const r: StorageReport = { files: files.length, bytes: 0, blob: { files: 0, bytes: 0 }, remove: { files: 0, bytes: 0, lab: 0, posted: 0, unused: 0 } };
  const doomed: string[] = [];
  for (const f of files) {
    r.bytes += f.size;
    if (f.store === "blob") { r.blob.files++; r.blob.bytes += f.size; }
    const postDir = f.pathname.match(/^brands\/[^/]+\/posts\/([^/]+)\//)?.[1];
    // An old Blob file already copied to R2: keep it only while a scheduled post may still fetch it.
    const moved = f.store === "blob" && used.has(f.url.replace(OLD_HOST, `${r2PublicBase()}/`));
    // Never touch the files of a post that is approved but not out yet: Zernio fetches them by the
    // address it was given when the post was booked, which may be this exact file.
    if (postDir && waiting.has(postDir)) continue;
    const why = f.pathname.startsWith("lab/") || f.pathname.startsWith("_check/") ? "lab"
      : postDir && posted.has(postDir) ? "posted"
      : moved ? "unused"
      : !used.has(f.url) && Date.now() - f.uploadedAt.getTime() > DAY ? "unused"
      : null;
    if (!why) continue;
    r.remove[why]++;
    r.remove.files++;
    r.remove.bytes += f.size;
    doomed.push(f.url);
  }
  if (!apply) return r;
  try {
    await deleteFiles(doomed);
    r.deleted = doomed.length;
  } catch (e) {
    r.error = e instanceof Error ? e.message : String(e);
  }
  return r;
}

export type MoveReport = { copied: number; left: number; failed: string[]; switched: boolean };

/**
 * Copies files the database still uses from Vercel Blob to R2 under the same path, a batch at a time
 * (call again until left is 0). When everything is copied, points the database at the R2 copies.
 * The Blob originals stay until the clean-up removes them.
 */
export async function moveToR2(budgetMs = 240_000): Promise<MoveReport> {
  if (!r2Configured()) throw new Error("R2 is not set up in Vercel.");
  const start = Date.now();
  const todo = [...(await referencedUrls())].filter((u) => OLD_HOST.test(u));
  const report: MoveReport = { copied: 0, left: 0, failed: [], switched: false };
  console.log(`move: ${todo.length} old addresses in use`);
  const one = async (url: string) => {
    if (Date.now() - start > budgetMs) { report.left++; return; }
    const key = decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ""));
    try {
      if (await r2Has(key)) return;
      const res = await fetch(url, { cache: "no-store" });
      if (res.status === 404) return; // already gone from Blob: nothing to copy
      if (!res.ok) throw new Error(`Blob ${res.status}`);
      await putFile(key, Buffer.from(await res.arrayBuffer()), res.headers.get("content-type") ?? "application/octet-stream", { exactKey: true });
      report.copied++;
    } catch (e) {
      const msg = `${key}: ${e instanceof Error ? `${e.message}${e.cause ? ` (${String((e.cause as Error).message ?? e.cause)})` : ""}` : e}`;
      console.error("move failed:", msg);
      report.failed.push(msg);
      report.left++;
    }
  };
  // A few at a time: quicker than one by one, gentle on both stores.
  for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map(one));
  console.log(`move: copied ${report.copied}, ${report.left} left, ${report.failed.length} failed`);
  if (report.left === 0 && report.failed.length === 0) {
    await switchUrls();
    report.switched = true;
  }
  return report;
}

/** Rewrites every old Blob address in the database to its R2 copy. */
async function switchUrls() {
  const cols = (await sql()`
    select table_name, column_name, data_type from information_schema.columns
    where table_schema = 'public' and data_type in ('text', 'character varying', 'jsonb', 'json')`) as { table_name: string; column_name: string; data_type: string }[];
  const to = `${r2PublicBase()}/`;
  for (const c of cols) {
    const col = `"${c.column_name}"`;
    const cast = c.data_type === "jsonb" ? "::jsonb" : c.data_type === "json" ? "::json" : "";
    await sql().query(
      `update "${c.table_name}" set ${col} = regexp_replace(${col}::text, 'https://[a-z0-9]+\\.public\\.blob\\.vercel-storage\\.com/', $1, 'g')${cast}
       where ${col}::text ~ 'https://[a-z0-9]+\\.public\\.blob\\.vercel-storage\\.com/'`,
      [to],
    );
  }
}
