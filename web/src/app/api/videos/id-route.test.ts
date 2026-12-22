import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { jsonResponse } from "@/test/http";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let GET: (
  request: Request,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;
let POST: (
  request: Request,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;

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

  const route = await import("@/app/api/videos/[id]/route");
  GET = route.GET;

  const filmRoute = await import("@/app/api/videos/[id]/film/route");
  POST = filmRoute.POST;
});

beforeEach(() => {
  setMockSessionUser(null);
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

test("GET /api/videos/[id] returns 401 without session", async () => {
  const { status, body } = await jsonResponse(await GET(new Request("http://localhost"), params(fixtures.videoA.id)));
  assert.equal(status, 401);
  assert.equal(body.error, "Unauthorized");
});

test("GET /api/videos/[id] returns 404 for non-owner", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const { status, body } = await jsonResponse(await GET(new Request("http://localhost"), params(fixtures.videoA.id)));
  assert.equal(status, 404);
  assert.equal(body.error, "Not found");
});

test("GET /api/videos/[id] returns pack for owner", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status, body } = await jsonResponse(await GET(new Request("http://localhost"), params(fixtures.videoA.id)));
  assert.equal(status, 200);
  assert.equal((body.video as { id: string }).id, fixtures.videoA.id);
  assert.ok(Array.isArray(body.packages));
  assert.ok(Array.isArray(body.broll));
});

test("POST /api/videos/[id]/film returns 404 for non-owner", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const { status, body } = await jsonResponse(
    await POST(new Request("http://localhost", { method: "POST" }), params(fixtures.videoA.id)),
  );
  assert.equal(status, 404);
  assert.equal(body.error, "Not found");
});

test("POST /api/videos/[id]/film sets filming status for owner", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status, body } = await jsonResponse(
    await POST(new Request("http://localhost", { method: "POST" }), params(fixtures.videoA.id)),
  );
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.status, "filming");
});

test("POST /api/videos/[id]/film returns 402 when AI is turned off for the creator", async () => {
  const saved = process.env.TEAL_DEFAULT_PLAN;
  process.env.TEAL_DEFAULT_PLAN = "none";
  try {
    setMockSessionUser({ id: fixtures.userA.id });
    const { status, body } = await jsonResponse(
      await POST(new Request("http://localhost", { method: "POST" }), params(fixtures.videoA.id)),
    );
    assert.equal(status, 402);
    assert.equal(body.error, "AI features are turned off on this install (TEAL_DEFAULT_PLAN=none).");
  } finally {
    if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
    else process.env.TEAL_DEFAULT_PLAN = saved;
  }
});
