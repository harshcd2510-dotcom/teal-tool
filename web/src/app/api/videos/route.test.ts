import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { jsonRequest, jsonResponse } from "@/test/http";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let GET: () => Promise<Response>;
let POST: (request: Request) => Promise<Response>;

function installNextServerMock() {
  mock.module("next/server", {
    namedExports: {
      NextResponse: {
        json(body: unknown, init?: ResponseInit) {
          return Response.json(body, init);
        },
      },
    },
  });
}

let lastCreateCut: { channelId?: string | null; userId?: string } | null = null;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  installNextServerMock();

  mock.module("@/auth", {
    namedExports: {
      auth: async () => {
        const { getMockSessionUser } = await import("@/test/mock-auth-state.ts");
        const user = getMockSessionUser();
        return user ? { user } : null;
      },
    },
  });

  mock.module("@/lib/videos/create-cut", {
    namedExports: {
      createCompleteCut: async (input: { channelId?: string | null; userId: string }) => {
        lastCreateCut = { channelId: input.channelId ?? null, userId: input.userId };
        return { videoId: fixtures.videoA.id, reused: false };
      },
    },
  });

  const route = await import("@/app/api/videos/route");
  GET = route.GET;
  POST = route.POST;
});

beforeEach(() => {
  setMockSessionUser(null);
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("GET /api/videos returns 401 without session", async () => {
  const { status, body } = await jsonResponse(await GET());
  assert.equal(status, 401);
  assert.equal(body.error, "Unauthorized");
});

test("GET /api/videos returns videos for authenticated owner", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status, body } = await jsonResponse(await GET());
  assert.equal(status, 200);
  assert.ok(Array.isArray(body.videos));
  assert.ok((body.videos as Array<{ id: string }>).some((video) => video.id === fixtures.videoA.id));
});

test("GET /api/videos returns empty list when user has no videos", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const { status, body } = await jsonResponse(await GET());
  assert.equal(status, 200);
  assert.deepEqual(body.videos, []);
});

test("POST /api/videos returns 401 without session", async () => {
  const { status, body } = await jsonResponse(
    await POST(jsonRequest({ topic: "New video topic for produce" })),
  );
  assert.equal(status, 401);
  assert.equal(body.error, "Unauthorized");
});

test("POST /api/videos returns 400 for invalid body", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status } = await jsonResponse(await POST(jsonRequest({ topic: "x".repeat(300) })));
  assert.equal(status, 400);
});

test("POST /api/videos returns 400 when desk input is empty", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status, body } = await jsonResponse(
    await POST(jsonRequest({ topic: "", notes: "", sourceUrl: "" })),
  );
  assert.equal(status, 400);
  assert.equal(body.error, "Need a sentence, notes, or a URL.");
});

test("POST /api/videos produces without a YouTube channel", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const { status, body } = await jsonResponse(
    await POST(jsonRequest({ topic: "Produce without channel" })),
  );
  assert.equal(status, 201);
  assert.equal(body.videoId, fixtures.videoA.id);
  assert.equal(lastCreateCut?.userId, fixtures.userB.id);
  assert.equal(lastCreateCut?.channelId, null);
});

test("POST /api/videos returns 201 for valid produce request", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status, body } = await jsonResponse(
    await POST(jsonRequest({ topic: "Valid produce topic" })),
  );
  assert.equal(status, 201);
  assert.equal(body.videoId, fixtures.videoA.id);
});

test("POST /api/videos returns 402 when AI is turned off for the creator", async () => {
  const saved = process.env.TEAL_DEFAULT_PLAN;
  process.env.TEAL_DEFAULT_PLAN = "none";
  try {
    setMockSessionUser({ id: fixtures.userB.id });
    const { status, body } = await jsonResponse(await POST(jsonRequest({ topic: "New video topic for produce" })));
    assert.equal(status, 402);
    assert.equal(body.error, "AI features are turned off on this install (TEAL_DEFAULT_PLAN=none).");
    assert.equal(body.billingUrl, "/settings?tab=usage");
  } finally {
    if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
    else process.env.TEAL_DEFAULT_PLAN = saved;
  }
});
