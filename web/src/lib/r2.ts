import "server-only";

import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const R2_ENV = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"] as const;

let client: S3Client | null = null;

function env(name: (typeof R2_ENV)[number]) {
  return process.env[name]?.trim() ?? "";
}

export function r2Configured(): boolean {
  return R2_ENV.every((key) => Boolean(env(key)));
}

export function r2SetupMessage() {
  return "Uploads need Cloudflare R2. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET in web/.env.local, then restart the app.";
}

/** True when deleting `uploadedKey` would not drop an object the DB already references. */
export function isOrphanUploadKey(
  uploadedKey: string,
  previouslyReferencedKey?: string | null,
): boolean {
  return uploadedKey.length > 0 && uploadedKey !== previouslyReferencedKey;
}

function requireR2() {
  const accountId = env("R2_ACCOUNT_ID");
  const accessKeyId = env("R2_ACCESS_KEY_ID");
  const secretAccessKey = env("R2_SECRET_ACCESS_KEY");
  const bucket = env("R2_BUCKET");
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error(r2SetupMessage());
  }
  if (!client) {
    client = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
  }
  return { client, bucket };
}

export async function putObject(
  key: string,
  body: Buffer | Uint8Array,
  contentType: string,
) {
  const { client: s3, bucket } = requireR2();
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

export async function deleteObject(key: string) {
  const { client: s3, bucket } = requireR2();
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/** Prefixes Teal writes per creator or per Video. Anything else is refused by `deletePrefix`. */
const DELETABLE_PREFIX = /^(?:(?:identity|voice|context)\/[^/]+|thumbs\/[^/]+)\/$/;

export function isDeletablePrefix(prefix: string): boolean {
  return DELETABLE_PREFIX.test(prefix);
}

/** Deletes every object under one creator/Video prefix (1,000 per request). Returns the count. */
export async function deletePrefix(prefix: string): Promise<number> {
  if (!isDeletablePrefix(prefix)) throw new Error(`Refusing to delete unexpected R2 prefix ${prefix}`);
  const { client: s3, bucket } = requireR2();
  let deleted = 0;
  let token: string | undefined;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
    );
    const keys = (page.Contents ?? []).flatMap((item) => (item.Key ? [{ Key: item.Key }] : []));
    if (keys.length > 0) {
      // DeleteObjects answers 200 even when some keys fail; those come back in Errors.
      const out = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys, Quiet: true } }));
      const failed = out.Errors?.length ?? 0;
      if (failed > 0) {
        throw new Error(`R2 could not delete ${failed} of ${keys.length} objects under ${prefix} (${out.Errors?.[0]?.Code ?? "error"})`);
      }
      deleted += keys.length;
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return deleted;
}

export async function putIdentityObject(
  key: string,
  body: Buffer | Uint8Array,
  contentType: string,
) {
  return putObject(key, body, contentType);
}

export async function presignGet(key: string, expiresIn = 120) {
  const { client: s3, bucket } = requireR2();
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn });
}

/** Reads one object (Face card photos for a face thumbnail). */
export async function getObjectBytes(key: string): Promise<{ bytes: Buffer; contentType: string | null }> {
  const { client: s3, bucket } = requireR2();
  const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!out.Body) throw new Error(`R2 object ${key} has no body`);
  return { bytes: Buffer.from(await out.Body.transformToByteArray()), contentType: out.ContentType ?? null };
}

export async function deleteIdentityObject(key: string) {
  return deleteObject(key);
}
