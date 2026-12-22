import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb } from "@/lib/db";
import { listLibrary } from "@/lib/reference-library";
import { REFERENCE_ITEM_KINDS, type ReferenceItemKind } from "@/lib/reference-library/types";

function parseKind(value: string | null): ReferenceItemKind | undefined {
  if (!value) return undefined;
  return (REFERENCE_ITEM_KINDS as readonly string[]).includes(value)
    ? (value as ReferenceItemKind)
    : undefined;
}

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }
  const url = new URL(request.url);
  const snapshot = await listLibrary(getDb(), session.user.id, {
    q: url.searchParams.get("q") ?? undefined,
    collectionId: url.searchParams.get("collectionId") ?? undefined,
    kind: parseKind(url.searchParams.get("kind")),
  });
  return NextResponse.json({
    evidenceClass: "reference",
    persistenceCap: null,
    collections: snapshot.collections,
    items: snapshot.items,
    publicByYoutubeId: snapshot.publicByYoutubeId,
  });
}
