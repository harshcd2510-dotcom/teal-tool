import assert from "node:assert/strict";
import test, { before, mock } from "node:test";

let sessionUser: { id: string } | null = null;
const deleted: string[] = [];
const signOuts: unknown[] = [];
let deleteAccountAction: (prev: null, formData: FormData) => Promise<{ error?: string } | null>;

before(async () => {
  mock.module("@/auth", {
    namedExports: {
      auth: async () => (sessionUser ? { user: sessionUser } : null),
      signOut: async (options: unknown) => {
        signOuts.push(options);
      },
    },
  });
  mock.module("@/lib/account/delete", {
    namedExports: {
      DELETE_CONFIRM_PHRASE: "delete my account",
      confirmMatches: (value: unknown) => value === "delete my account",
      deleteAccount: async (userId: string) => {
        deleted.push(userId);
        return { googleRevoked: true, r2: "deleted" };
      },
    },
  });
  ({ deleteAccountAction } = await import("@/app/settings/account-actions"));
});

function form(confirm: string) {
  const fd = new FormData();
  fd.set("confirm", confirm);
  return fd;
}

test("signed out: nothing is deleted", async () => {
  sessionUser = null;
  assert.deepEqual(await deleteAccountAction(null, form("delete my account")), { error: "Sign in first." });
  assert.equal(deleted.length, 0);
});

test("wrong phrase: nothing is deleted", async () => {
  sessionUser = { id: "u1" };
  const result = await deleteAccountAction(null, form("delete"));
  assert.match(result?.error ?? "", /delete my account/);
  assert.equal(deleted.length, 0);
});

test("typed phrase: deletes the signed-in creator and signs out to Home", async () => {
  sessionUser = { id: "u1" };
  await deleteAccountAction(null, form("delete my account"));
  assert.deepEqual(deleted, ["u1"]);
  assert.deepEqual(signOuts, [{ redirectTo: "/?desk=deleted" }]);
});
