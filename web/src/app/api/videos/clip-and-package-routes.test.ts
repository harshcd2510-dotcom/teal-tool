import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { jsonRequest, jsonResponse } from "@/test/http";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let POST: (
  request: Request,
  context: { params: Promise<{ id: string; momentId: string }> },
) => Promise<Response>;
let choosePackagePOST: (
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

  const clipRoute = await import("@/app/api/videos/[id]/broll/[momentId]/generate/route");
  POST = clipRoute.POST;

  const chooseRoute = await import("@/app/api/videos/[id]/choose-package/route");
  choosePackagePOST = chooseRoute.POST;
});

beforeEach(() => {
  setMockSessionUser(null);
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

function clipParams(id: string, momentId: string) {
  return { params: Promise.resolve({ id, momentId }) };
}

function videoParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

test("POST clip generate returns 401 without session", async () => {
  const { status, body } = await jsonResponse(
    await POST(new Request("http://localhost", { method: "POST" }), clipParams(fixtures.videoA.id, fixtures.brollGenerate.id)),
  );
  assert.equal(status, 401);
  assert.equal(body.error, "Unauthorized");
});

test("POST clip generate returns 404 for non-owner", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const { status, body } = await jsonResponse(
    await POST(new Request("http://localhost", { method: "POST" }), clipParams(fixtures.videoA.id, fixtures.brollGenerate.id)),
  );
  assert.equal(status, 404);
  assert.equal(body.error, "Not found");
});

test("POST clip generate returns 400 for filmed moment", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status, body } = await jsonResponse(
    await POST(new Request("http://localhost", { method: "POST" }), clipParams(fixtures.videoA.id, fixtures.brollFilm.id)),
  );
  assert.equal(status, 400);
  assert.match(String(body.error), /filmed/i);
});

test("POST clip generate returns 409 when generation is deferred", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status, body } = await jsonResponse(
    await POST(new Request("http://localhost", { method: "POST" }), clipParams(fixtures.videoA.id, fixtures.brollGenerate.id)),
  );
  assert.equal(status, 409);
  assert.equal(body.deferred, true);
  assert.match(String(body.error), /not enabled/i);
});

test("POST choose-package returns 404 for non-owner", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const { status, body } = await jsonResponse(
    await choosePackagePOST(jsonRequest({ packageId: fixtures.packageA.id }), videoParams(fixtures.videoA.id)),
  );
  assert.equal(status, 404);
  assert.equal(body.error, "Not found");
});

test("POST choose-package returns 400 for invalid body", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status } = await jsonResponse(
    await choosePackagePOST(jsonRequest({}), videoParams(fixtures.videoA.id)),
  );
  assert.equal(status, 400);
});

test("POST choose-package returns 404 for unknown package", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status, body } = await jsonResponse(
    await choosePackagePOST(jsonRequest({ packageId: "missing-package" }), videoParams(fixtures.videoA.id)),
  );
  assert.equal(status, 404);
  assert.equal(body.error, "Package not found");
});

test("POST choose-package records choice for owner", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const { status, body } = await jsonResponse(
    await choosePackagePOST(jsonRequest({ packageId: fixtures.packageA.id }), videoParams(fixtures.videoA.id)),
  );
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.packageId, fixtures.packageA.id);
});
