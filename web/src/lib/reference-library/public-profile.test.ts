import assert from "node:assert/strict";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { addToMyChannels } from "@/lib/reference-library/my-channels";
import {
  buildPublicChannelProfile,
  loadMyChannelPublicProfile,
  publicProfileBrief,
  publicProfileClaims,
  titlePatterns,
  type PublicProfileVideo,
} from "@/lib/reference-library/public-profile";
import { canonicalChannelUrl } from "@/lib/reference-library/parse-youtube";
import { putPublicCache } from "@/lib/reference-library/store";

const NOW = new Date("2026-10-07T12:00:00Z");
const DAY = 86_400_000;

function video(i: number, overrides: Partial<PublicProfileVideo> = {}): PublicProfileVideo {
  return {
    youtubeId: `v${i}`,
    channelYoutubeId: "UCprofile",
    title: `Video ${i}`,
    // Every 7 days, all on a Wednesday (NOW is a Wednesday).
    publishedAt: new Date(NOW.getTime() - (i + 1) * 7 * DAY),
    durationS: 600,
    viewCount: 1000,
    ...overrides,
  };
}

const channel = { youtubeId: "UCprofile", title: "Chess Corner", handle: "@chesscorner", subscriberCount: 12000 };

test("profile: rhythm, usual weekday, format split and medians", () => {
  const videos = [
    ...Array.from({ length: 12 }, (_, i) => video(i, { viewCount: 1000 + i })),
    ...Array.from({ length: 4 }, (_, i) => video(20 + i, { durationS: 45, viewCount: 5000 })),
  ];
  const profile = buildPublicChannelProfile({ channel, videos, now: NOW })!;
  assert.equal(profile.videoCount, 16);
  // 12 weekly uploads, of which 12 fall inside 90 days (weeks 1..12 = 84 days).
  assert.equal(profile.rhythm.uploadsPerWeek, Math.round((12 / (90 / 7)) * 10) / 10);
  assert.equal(profile.rhythm.usualWeekday, "Wednesday");
  assert.deepEqual(profile.formats, { shorts: 4, long: 12, typicalLongS: 600 });
  assert.equal(profile.medianViews.short, 5000);
  assert.equal(profile.medianViews.long, 1005.5);
  assert.equal(profile.topTitles[0]!.viewCount, 5000);
  assert.ok(profile.topTitles.length <= 10);
});

test("profile: a breakout is called out against the channel's own usual", () => {
  const videos = Array.from({ length: 10 }, (_, i) => video(i));
  videos.push(video(30, { youtubeId: "big", title: "The one that blew up", publishedAt: new Date(NOW.getTime() - 20 * DAY), viewCount: 9000 }));
  const profile = buildPublicChannelProfile({ channel, videos, now: NOW })!;
  assert.equal(profile.breakouts[0]!.title, "The one that blew up");
  assert.equal(profile.breakouts[0]!.label, "9× usual");
});

test("profile: no uploads means no profile", () => {
  assert.equal(buildPublicChannelProfile({ channel, videos: [], now: NOW }), null);
});

test("title patterns report only habits a quarter of titles share", () => {
  const out = titlePatterns(["How to win at chess", "How I lost 10 games", "Why do I blunder?", "My best game"]);
  assert.ok(out.some((line) => line.includes("\"how to\" or \"how I\"")));
  assert.ok(out.some((line) => line.startsWith("25% of titles use a number")));
  assert.ok(!out.some((line) => line.includes("ALL CAPS")));
  assert.deepEqual(titlePatterns(["one", "two"]), []);
});

test("claims are reference scope and never mention CTR or retention", () => {
  const profile = buildPublicChannelProfile({ channel, videos: Array.from({ length: 10 }, (_, i) => video(i)), now: NOW })!;
  const claims = publicProfileClaims(profile);
  assert.ok(claims.length >= 2);
  for (const claim of claims) {
    assert.equal(claim.scope, "reference");
    assert.equal(claim.provenance.channelId, undefined);
    assert.doesNotMatch(claim.text, /\bCTR\b|retention|impressions/i);
  }
  const brief = publicProfileBrief(profile);
  assert.match(brief, /public YouTube data only/);
  assert.match(brief, /Never estimate them/);
});

const users: string[] = [];
const cacheIds: string[] = [];
after(async () => {
  const db = getDb();
  if (users.length) await db.delete(schema.users).where(inArray(schema.users.id, users));
  if (cacheIds.length) await db.delete(schema.youtubePublicCache).where(inArray(schema.youtubePublicCache.youtubeId, cacheIds));
});

test("loads the first My channels entry's profile from the shared cache", async () => {
  const db = getDb();
  const userId = crypto.randomUUID();
  await db.insert(schema.users).values({ id: userId, email: `pp-${userId.slice(0, 8)}@teal.test` });
  users.push(userId);
  assert.equal(await loadMyChannelPublicProfile(db, userId), null);

  const channelId = `UC${crypto.randomUUID().replace(/-/g, "").slice(0, 22)}`;
  const now = new Date();
  await putPublicCache(db, { youtubeId: channelId, kind: "channel", title: "Public Pat", statisticsJson: { subscriberCount: "321" } });
  cacheIds.push(channelId);
  for (let i = 0; i < 3; i += 1) {
    const id = `pp${channelId.slice(2, 10)}${i}`;
    await putPublicCache(db, {
      youtubeId: id,
      kind: "video",
      title: `Pat video ${i}`,
      channelYoutubeId: channelId,
      publishedAt: new Date(now.getTime() - (i + 1) * 3 * DAY),
      durationS: 500,
      viewCount: 100 * (i + 1),
    });
    cacheIds.push(id);
  }
  await addToMyChannels(db, userId, canonicalChannelUrl(channelId));
  const profile = await loadMyChannelPublicProfile(db, userId);
  assert.ok(profile);
  assert.equal(profile.title, "Public Pat");
  assert.equal(profile.subscriberCount, 321);
  assert.equal(profile.videoCount, 3);
  assert.equal(profile.topTitles[0]!.title, "Pat video 2");

  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  assert.ok(user);
});
