import { eq, inArray } from "drizzle-orm";
import { closeDb, getDb, schema } from "@/lib/db";

export type TestFixtures = {
  userA: { id: string };
  userB: { id: string };
  channelA: { id: string };
  videoA: { id: string };
  packageA: { id: string };
  brollGenerate: { id: string };
  brollFilm: { id: string };
};

function testId(label: string) {
  return `test-hardening-${label}-${crypto.randomUUID()}`;
}

export async function seedTestFixtures(): Promise<{ fixtures: TestFixtures; cleanup: () => Promise<void> }> {
  const db = getDb();
  const userAId = testId("user-a");
  const userBId = testId("user-b");
  const youtubeChannelId = testId("yt-channel");

  await db.insert(schema.users).values([
    { id: userAId, email: `${userAId}@test.local`, name: "User A" },
    { id: userBId, email: `${userBId}@test.local`, name: "User B" },
  ]);

  const [channelA] = await db
    .insert(schema.channels)
    .values({
      userId: userAId,
      youtubeChannelId,
      title: "Test Channel A",
      oauthScopes: ["openid"],
    })
    .returning({ id: schema.channels.id });

  const [videoA] = await db
    .insert(schema.videos)
    .values({
      userId: userAId,
      channelId: channelA.id,
      topicInput: "How to test TEAL APIs",
      kind: "next",
      status: "cut_ready",
      researchJson: { topic: "How to test TEAL APIs" },
      kitJson: { title: "Test package A" },
    })
    .returning({ id: schema.videos.id });

  const [packageA] = await db
    .insert(schema.packages)
    .values({
      videoId: videoA.id,
      slot: "a",
      title: "Test package A",
      job: "browse",
      recommended: true,
    })
    .returning({ id: schema.packages.id });

  const [brollGenerate] = await db
    .insert(schema.brollMoments)
    .values({
      videoId: videoA.id,
      kind: "generate",
      title: "Generated clip",
      prompt: "8s b-roll of desk setup",
      status: "idle",
    })
    .returning({ id: schema.brollMoments.id });

  const [brollFilm] = await db
    .insert(schema.brollMoments)
    .values({
      videoId: videoA.id,
      kind: "film",
      title: "Film this clip",
      prompt: "Creator films on camera",
      status: "idle",
    })
    .returning({ id: schema.brollMoments.id });

  const fixtures: TestFixtures = {
    userA: { id: userAId },
    userB: { id: userBId },
    channelA: { id: channelA.id },
    videoA: { id: videoA.id },
    packageA: { id: packageA.id },
    brollGenerate: { id: brollGenerate.id },
    brollFilm: { id: brollFilm.id },
  };

  const cleanup = async () => {
    const dbCleanup = getDb();
    await dbCleanup.delete(schema.users).where(inArray(schema.users.id, [userAId, userBId]));
    await closeDb();
  };

  return { fixtures, cleanup };
}

export async function deleteUsageForChannel(channelId: string) {
  const db = getDb();
  await db.delete(schema.generationUsage).where(eq(schema.generationUsage.channelId, channelId));
}
