import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { presignGet, r2Configured } from "@/lib/r2";
import { getOwnedVideo } from "@/lib/videos/access";
import { safeErrorDetail } from "@/lib/log/safe-error";

function fileName(title: string, slot: string, type: string) {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
  return `${base || "thumbnail"}-${slot}.${ext}`;
}

/** Download a package thumbnail as a file (owner only). */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; packageId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, packageId } = await context.params;
  const owned = await getOwnedVideo(session.user.id, id);
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!r2Configured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });

  const [pkg] = await getDb()
    .select({ title: schema.packages.title, slot: schema.packages.slot, key: schema.packages.thumbR2Key })
    .from(schema.packages)
    .where(and(eq(schema.packages.id, packageId), eq(schema.packages.videoId, id)))
    .limit(1);
  if (!pkg?.key) return NextResponse.json({ error: "No thumbnail yet" }, { status: 404 });

  try {
    const upstream = await fetch(await presignGet(pkg.key));
    if (!upstream.ok || !upstream.body) throw new Error(`r2 ${upstream.status}`);
    const type = upstream.headers.get("content-type") ?? "image/jpeg";
    return new NextResponse(upstream.body, {
      headers: {
        "content-type": type,
        "content-disposition": `attachment; filename="${fileName(pkg.title, pkg.slot, type)}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("GET thumb download failed", safeErrorDetail(error));
    return NextResponse.json({ error: "Could not download" }, { status: 502 });
  }
}
