import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { parseJsonBody } from "@/lib/http/parse-json-body";
import { resolveAutoTier } from "@/lib/videos/auto-tier";
import { createCompleteCut } from "@/lib/videos/create-cut";
import { normalizeDeskInput, DESK_NOTES_MAX, DESK_SOURCE_URL_MAX, DESK_TOPIC_MAX } from "@/lib/videos/desk-input";
import { parseLengthKey, parseMemoryOn } from "@/lib/videos/production-package";
import { meteredAction } from "@/lib/metering/session";
import { noPlanResponse } from "@/lib/metering/no-plan";
import { produceBlockedMessage } from "@/lib/metering/produce-gate";
import { safeErrorDetail } from "@/lib/log/safe-error";

const bodySchema = z.object({
  topic: z.string().trim().max(DESK_TOPIC_MAX).optional(),
  notes: z.string().trim().max(DESK_NOTES_MAX).optional(),
  sourceUrl: z.string().trim().max(DESK_SOURCE_URL_MAX).optional(),
  channelMemory: z.union([z.boolean(), z.enum(["on", "off", "true", "false", "1", "0"])]).optional(),
  lengthKey: z.string().optional(),
  /** @deprecated Prefer Auto routing; ignored unless explicitly passed for tools. */
  tier: z.enum(["instant", "quality"]).optional(),
  kind: z.enum(["next", "partial_tool"]).optional(),
  sourceTool: z.enum(["thumbs", "script", "broll"]).nullable().optional(),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const db = getDb();
  const videos = await db
    .select()
    .from(schema.videos)
    .where(eq(schema.videos.userId, session.user.id));
  return NextResponse.json({ videos });
}

export async function POST(...args: Parameters<typeof POSTImpl>): ReturnType<typeof POSTImpl> {
  return meteredAction(() => POSTImpl(...args), noPlanResponse);
}

async function POSTImpl(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const blocked = await produceBlockedMessage(session.user.id);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 429 });
  const parsedBody = await parseJsonBody(request);
  if (!parsedBody.ok) {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const desk = normalizeDeskInput({
    topic: parsed.data.topic,
    notes: parsed.data.notes,
    sourceUrl: parsed.data.sourceUrl,
  });
  if (!desk) {
    return NextResponse.json({ error: "Need a sentence, notes, or a URL." }, { status: 400 });
  }
  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, session.user.id))
    .limit(1);
  try {
    const result = await createCompleteCut({
      channelId: channel?.id ?? null,
      userId: session.user.id,
      topic: desk.topic,
      notes: desk.notes,
      sourceUrl: desk.sourceUrl,
      tier: resolveAutoTier(parsed.data.tier),
      kind: parsed.data.kind,
      sourceTool: parsed.data.sourceTool ?? null,
      channelMemoryOn: parseMemoryOn(parsed.data.channelMemory ?? true),
      lengthKey: parseLengthKey(parsed.data.lengthKey),
      mode: parsed.data.kind === "partial_tool" ? "sync" : "progressive",
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error("POST /api/videos failed", safeErrorDetail(error));
    return NextResponse.json({ error: "Could not create cut" }, { status: 500 });
  }
}
