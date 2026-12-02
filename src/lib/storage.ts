import "server-only";
import { del, list } from "@vercel/blob";
import { neon } from "@neondatabase/serverless";

// Keeps Blob storage small. Three kinds of file can go:
// - test files from the model lab (lab/…);
// - the finished files made for posting once the post has gone out (the platforms keep their own copy);
// - anything nothing in the database points at any more (re-made photos, superseded exports, deleted posts),
//   once it is a day old so a file being saved right now is never caught.

const sql = () => neon(process.env.DATABASE_URL!);
const BLOB_URL = /https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/[^\s"'\\)]+/g;
const DAY = 86400_000;

export type StorageReport = {
  files: number; bytes: number;
  remove: { files: number; bytes: number; lab: number; posted: number; unused: number };
  deleted?: number; error?: string;
};

async function allBlobs() {
  const out: { url: string; pathname: string; size: number; uploadedAt: Date }[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ cursor, limit: 1000 });
    out.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return out;
}

/** Every Blob URL any row in the database mentions. */
async function referencedUrls(): Promise<Set<string>> {
  const tables = (await sql()`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as { table_name: string }[];
  const urls = new Set<string>();
  for (const { table_name } of tables) {
    const rows = (await sql().query(`select t::text as row from "${table_name}" t`)) as { row: string }[];
    for (const { row } of rows) for (const m of row.matchAll(BLOB_URL)) urls.add(m[0].replace(/[.,]+$/, ""));
  }
  return urls;
}

/** Works out what can go and, with apply, deletes it. */
export async function cleanStorage(apply: boolean): Promise<StorageReport> {
  const blobs = await allBlobs();
  const used = await referencedUrls();
  const posted = new Set(((await sql()`select id from posts where status = 'posted'`) as { id: string }[]).map((r) => r.id));
  const report: StorageReport = { files: blobs.length, bytes: 0, remove: { files: 0, bytes: 0, lab: 0, posted: 0, unused: 0 } };
  const doomed: string[] = [];
  for (const b of blobs) {
    report.bytes += b.size;
    const postDir = b.pathname.match(/^brands\/[^/]+\/posts\/([^/]+)\//)?.[1];
    const why = b.pathname.startsWith("lab/") ? "lab"
      : postDir && posted.has(postDir) ? "posted"
      : !used.has(b.url) && Date.now() - new Date(b.uploadedAt).getTime() > DAY ? "unused"
      : null;
    if (!why) continue;
    report.remove[why]++;
    report.remove.files++;
    report.remove.bytes += b.size;
    doomed.push(b.url);
  }
  if (!apply) return report;
  let deleted = 0;
  try {
    for (let i = 0; i < doomed.length; i += 100) {
      await del(doomed.slice(i, i + 100));
      deleted += doomed.slice(i, i + 100).length;
    }
  } catch (e) {
    report.error = e instanceof Error ? e.message : String(e);
  }
  report.deleted = deleted;
  return report;
}
