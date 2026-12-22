import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { parseJsonBody } from "@/lib/http/parse-json-body";
import { getOwnedVideo } from "@/lib/videos/access";
import { recordPackageChoice } from "@/lib/videos/match-published";
import { safeErrorDetail } from "@/lib/log/safe-error";

const bodySchema = z.object({ packageId: z.string().min(1) });

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsedBody = await parseJsonBody(request);
  if (!parsedBody.ok) {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { id } = await context.params;
  const owned = await getOwnedVideo(session.user.id, id);
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const parsed = bodySchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  try {
    const chosen = await recordPackageChoice(id, parsed.data.packageId);
    if (!chosen) return NextResponse.json({ error: "Package not found" }, { status: 404 });
    return NextResponse.json({ ok: true, packageId: chosen.id });
  } catch (error) {
    console.error("POST choose-package failed", safeErrorDetail(error));
    return NextResponse.json({ error: "Could not choose package" }, { status: 500 });
  }
}
