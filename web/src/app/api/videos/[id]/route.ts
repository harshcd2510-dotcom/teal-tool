import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { getOwnedVideo } from "@/lib/videos/access";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const owned = await getOwnedVideo(session.user.id, id);
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const db = getDb();
  const [packages, sections, broll, interventions] = await Promise.all([
    db.select().from(schema.packages).where(eq(schema.packages.videoId, id)),
    db.select().from(schema.sections).where(eq(schema.sections.videoId, id)),
    db.select().from(schema.brollMoments).where(eq(schema.brollMoments.videoId, id)),
    db.select().from(schema.interventions).where(eq(schema.interventions.videoId, id)),
  ]);

  return NextResponse.json({
    video: owned.video,
    packages,
    sections,
    broll,
    interventions,
  });
}
