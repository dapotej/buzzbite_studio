import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/accounts";
import { handle } from "@/lib/http";
import { advanceTest, advanceVoiceTest, checkModels, listRuns, retryJob, startTest, startVoiceTest } from "@/lib/lab";

export const maxDuration = 120;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("models") }),
  z.object({ action: z.literal("test"), picked: z.array(z.string().max(120)).min(1).max(6), voice: z.string().max(40).optional() }),
  z.object({ action: z.literal("advance"), id: z.uuid() }),
  z.object({ action: z.literal("retry"), id: z.uuid(), model: z.string().max(120) }),
  z.object({ action: z.literal("voice"), reference: z.url().refine((u) => new URL(u).hostname.endsWith(".public.blob.vercel-storage.com")) }),
  z.object({ action: z.literal("advance-voice"), id: z.uuid() }),
]);

/** Internal model lab: Buzzbite's own workspace only. */
export const POST = handle(async (req: Request) => {
  const s = await requireSession();
  if (s.workspace.plan !== "internal") return NextResponse.json({ error: "Not found." }, { status: 404 });
  const b = Body.parse(await req.json());
  if (b.action === "models") await checkModels();
  if (b.action === "test") await startTest(b.picked, b.voice);
  if (b.action === "advance") await advanceTest(b.id);
  if (b.action === "retry") await retryJob(b.id, b.model);
  if (b.action === "voice") await startVoiceTest(b.reference);
  if (b.action === "advance-voice") await advanceVoiceTest(b.id);
  return NextResponse.json({ runs: await listRuns() });
});
