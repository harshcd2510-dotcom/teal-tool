"use server";

import { and, eq } from "drizzle-orm";
import { updateProductionSettings } from "@/lib/settings/creator-settings";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { IDENTITY_KINDS, type IdentityKind } from "@/lib/identity";
import { resetLlmSpendLedger } from "@/lib/llm";
import {
  deleteIdentityObject,
  isOrphanUploadKey,
  putIdentityObject,
  r2Configured,
  r2SetupMessage,
} from "@/lib/r2";
import { verifyImageUploadBytes, UploadBytesError } from "@/lib/storage/upload-bytes";
import { parseProductionPatch } from "@/lib/settings/production";
import { saveIdentityField } from "@/lib/identity/store";
import { safeErrorDetail } from "@/lib/log/safe-error";

/** Identity stills, not package/YouTube thumbs. */
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export type IdentityActionState = { error?: string };
export type ProductionActionState = { error?: string };

function parseKind(value: unknown): IdentityKind | null {
  const kind = String(value ?? "");
  return IDENTITY_KINDS.includes(kind as IdentityKind) ? (kind as IdentityKind) : null;
}

function contentTypeFor(file: File): string | null {
  const type = file.type.toLowerCase();
  if (ALLOWED_TYPES.has(type)) return type;
  const name = file.name.toLowerCase();
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return null;
}

async function requireUserId() {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." } as const;
  if (!process.env.DATABASE_URL) return { error: "Database is not configured." } as const;
  return { userId: session.user.id } as const;
}

function refreshIdentity() {
  revalidatePath("/settings");
  revalidatePath("/identity");
  revalidatePath("/videos", "layout");
  revalidatePath("/work");
}

export async function uploadIdentityRef(formData: FormData): Promise<IdentityActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  if (!r2Configured()) return { error: r2SetupMessage() };

  const kind = parseKind(formData.get("kind"));
  if (!kind) return { error: "Choose front, three-quarter, or smile." };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose a JPEG, PNG, or WebP photo." };
  }
  if (file.size > MAX_BYTES) return { error: "Photo must be 5 MB or smaller." };
  const contentType = contentTypeFor(file);
  if (!contentType) return { error: "Use JPEG, PNG, or WebP." };

  const key = `identity/${authz.userId}/${kind}`;
  const rawBody = Buffer.from(await file.arrayBuffer());
  let body: Buffer;
  let storedContentType: string;
  try {
    const verified = await verifyImageUploadBytes(rawBody);
    storedContentType = verified.contentType;
    body = rawBody;
  } catch (error) {
    return {
      error: error instanceof UploadBytesError ? error.userMessage : "Use JPEG, PNG, or WebP.",
    };
  }
  const db = getDb();
  const [existing] = await db
    .select({ r2Key: schema.identityRefs.r2Key })
    .from(schema.identityRefs)
    .where(and(eq(schema.identityRefs.userId, authz.userId), eq(schema.identityRefs.kind, kind)))
    .limit(1);
  try {
    await putIdentityObject(key, body, storedContentType);
  } catch (error) {
    console.error("Failed to upload identity photo", safeErrorDetail(error));
    return { error: "Upload failed. Try again." };
  }

  const now = new Date();
  try {
    await db
      .insert(schema.identityRefs)
      .values({
        userId: authz.userId,
        kind,
        r2Key: key,
        consentAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.identityRefs.userId, schema.identityRefs.kind],
        set: { r2Key: key, consentAt: now },
      });
  } catch (error) {
    console.error("Failed to save identity photo record", safeErrorDetail(error));
    if (isOrphanUploadKey(key, existing?.r2Key)) {
      try {
        await deleteIdentityObject(key);
      } catch (cleanupError) {
        console.error("Failed to delete orphan identity photo", safeErrorDetail(cleanupError));
      }
    }
    return { error: "Upload failed. Try again." };
  }

  refreshIdentity();
  return {};
}

export async function deleteIdentityRef(kind: string): Promise<IdentityActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  const parsed = parseKind(kind);
  if (!parsed) return { error: "Unknown photo slot." };

  const db = getDb();
  const [existing] = await db
    .select()
    .from(schema.identityRefs)
    .where(and(eq(schema.identityRefs.userId, authz.userId), eq(schema.identityRefs.kind, parsed)))
    .limit(1);

  await db
    .delete(schema.identityRefs)
    .where(and(eq(schema.identityRefs.userId, authz.userId), eq(schema.identityRefs.kind, parsed)));

  if (existing && r2Configured()) {
    const expectedPrefix = `identity/${authz.userId}/`;
    if (existing.r2Key.startsWith(expectedPrefix)) {
      try {
        await deleteIdentityObject(existing.r2Key);
      } catch (error) {
        console.error("Failed to delete identity object", safeErrorDetail(error));
      }
    } else {
      console.error("Refusing to delete identity object with unexpected key", existing.r2Key);
    }
  }

  refreshIdentity();
  return {};
}

export async function updateProductionDefault(formData: FormData): Promise<ProductionActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;

  const patch = parseProductionPatch(
    String(formData.get("field") ?? ""),
    String(formData.get("value") ?? ""),
  );
  if (!patch) return { error: "That setting cannot be changed." };

  await updateProductionSettings(authz.userId, patch);
  if (typeof patch.useFaceOnThumbs === "boolean") {
    await saveIdentityField({
      userId: authz.userId,
      card: "creative_thumb",
      key: "face_usage",
      value: patch.useFaceOnThumbs ? "on" : "off",
    });
  }
  revalidatePath("/settings");
  revalidatePath("/identity");
  return {};
}

export async function resetLlmSpendAction() {
  if (process.env.NODE_ENV !== "development") return;
  const authz = await requireUserId();
  if ("error" in authz) return;
  await resetLlmSpendLedger();
  revalidatePath("/");
  revalidatePath("/settings");
}
