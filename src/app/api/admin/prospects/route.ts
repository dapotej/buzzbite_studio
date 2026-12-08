import { NextResponse, after } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { handle } from "@/lib/http";
import { autoSend, createProspect, getProspect, listProspects, makePack, sendPack, setAutoSend } from "@/lib/prospects";

// Making a pack takes a minute or two, after the reply has gone.
export const maxDuration = 300;

async function internal() {
  const s = await requireSession();
  return s.workspace.plan === "internal" && s.role === "owner";
}
const state = async () => ({ prospects: await listProspects(), autoSend: await autoSend() });
const nope = () => NextResponse.json({ error: "Not found." }, { status: 404 });

export const GET = handle(async () => {
  if (!(await internal())) return nope();
  return NextResponse.json(await state());
});

const Create = z.object({
  email: z.email().max(200),
  name: z.string().trim().max(120).default(""),
  company: z.string().trim().max(160).default(""),
  website: z.string().trim().min(3).max(200),
  note: z.string().trim().max(300).default(""),
});

/** Adds a prospect by hand (someone you met, or a practice you want to approach) and makes their pack. */
export const POST = handle(async (req: Request) => {
  if (!(await internal())) return nope();
  const b = Create.parse(await req.json());
  const { prospect, existed } = await createProspect({ ...b, source: "admin" });
  if (existed) return NextResponse.json({ error: `${prospect.domain} already has free posts (${prospect.status}).` }, { status: 400 });
  after(() => makePack(prospect.id));
  return NextResponse.json(await state());
});

const Patch = z.union([
  z.object({ id: z.uuid(), action: z.enum(["make", "send"]), keepExplainer: z.boolean().optional() }),
  z.object({ autoSend: z.boolean() }),
]);

/** Make (or remake) a pack, email it, or switch sending without a check on or off. */
export const PATCH = handle(async (req: Request) => {
  if (!(await internal())) return nope();
  const b = Patch.parse(await req.json());
  if ("autoSend" in b) {
    await setAutoSend(b.autoSend);
    return NextResponse.json(await state());
  }
  const p = await getProspect(b.id);
  if (!p) return nope();
  if (b.action === "make") {
    if (p.status === "claimed") return NextResponse.json({ error: "They've already signed up with these posts." }, { status: 400 });
    after(() => makePack(p.id, { keepExplainer: b.keepExplainer }));
  } else {
    const r = await sendPack(p.id);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  }
  return NextResponse.json(await state());
});
