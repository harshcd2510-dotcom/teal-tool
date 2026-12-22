import assert from "node:assert/strict";
import test from "node:test";
import { assembleIntelligence } from "../intelligence/assemble.ts";
import {
  assertPersistenceAllowed,
  assertReferenceClaims,
  autoPromoteLibraryToIdentity,
  refusePromoteToOwnedEvidence,
  refuseReferenceWriteToOwnedTable,
  withAttachedReferences,
  wouldExceedLibraryCap,
} from "./boundary.ts";
import { referenceItemsToClaims } from "./claims.ts";
import { OwnedReferenceBoundaryError } from "./errors.ts";
import { LIBRARY_PERSISTENCE_CAP, type ReferenceItemRecord } from "./types.ts";

function item(partial: Partial<ReferenceItemRecord> = {}): ReferenceItemRecord {
  return {
    id: "item-1",
    userId: "user-a",
    kind: "channel",
    url: "https://www.youtube.com/channel/UCRLTEST0000000000000001",
    youtubeId: "UCRLTEST0000000000000001",
    canonicalKey: "channel:UCRLTEST0000000000000001",
    title: "External channel",
    notes: "study packaging",
    styleLabels: ["proof-first"],
    selected: false,
    collectionIds: [],
    evidenceClass: "reference",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  };
}

test("RL13 there is no 10-item persistence cap", () => {
  assert.equal(LIBRARY_PERSISTENCE_CAP, null);
  assert.equal(wouldExceedLibraryCap(10), false);
  assert.equal(wouldExceedLibraryCap(500), false);
  assert.doesNotThrow(() => assertPersistenceAllowed(12));
});

test("RL12 reference claims cannot be labeled channel or carry owned provenance", () => {
  const claims = referenceItemsToClaims([item()]);
  assert.ok(claims.every((claim) => claim.scope === "reference"));
  assert.ok(claims.every((claim) => claim.provenance.sourceType === "teal_reference"));
  assert.ok(claims.every((claim) => !claim.provenance.channelId));
  assert.throws(
    () =>
      assertReferenceClaims([
        {
          ...claims[0]!,
          scope: "channel",
        },
      ]),
    OwnedReferenceBoundaryError,
  );
  assert.throws(() => refusePromoteToOwnedEvidence(item()), OwnedReferenceBoundaryError);
  assert.throws(
    () => autoPromoteLibraryToIdentity({ collectionId: item().id }),
    OwnedReferenceBoundaryError,
  );
  assert.throws(() => refuseReferenceWriteToOwnedTable("channels"), OwnedReferenceBoundaryError);
  assert.throws(() => refuseReferenceWriteToOwnedTable("lessons"), OwnedReferenceBoundaryError);
  assert.throws(
    () =>
      assertReferenceClaims([
        {
          ...claims[0]!,
          provenance: { sourceType: "teal_choice", channelId: "owned-channel" },
        },
      ]),
    OwnedReferenceBoundaryError,
  );
  assert.doesNotThrow(() => refuseReferenceWriteToOwnedTable("reference_items"));
});

test("RL12 assembler channel claims stay distinct from attached references", () => {
  const bundle = assembleIntelligence({
    channelId: "owned-channel",
    memoryOn: true,
    facts: {
      channelId: "owned-channel",
      learningVideoN: 20,
      reachImpressions: 20000,
      browseCtrMedian: 4.2,
      searchCtrMedian: null,
      holdMedian: 40,
      durationMedianS: 600,
    },
  });
  const merged = withAttachedReferences(bundle, referenceItemsToClaims([item()]));
  assert.ok(merged.claims.some((claim) => claim.scope === "channel"));
  assert.ok(merged.claims.some((claim) => claim.scope === "reference"));
  assert.ok(
    merged.claims
      .filter((claim) => claim.scope === "reference")
      .every((claim) => claim.provenance.channelId == null),
  );
  assert.ok(
    !merged.claims.some(
      (claim) => claim.scope === "channel" && claim.id.startsWith("reference:"),
    ),
  );
});

test("RL22 Memory ON without attach does not dump Library into the engine bundle", () => {
  const on = assembleIntelligence({
    channelId: "owned-channel",
    memoryOn: true,
    facts: {
      channelId: "owned-channel",
      learningVideoN: 20,
      reachImpressions: 20000,
      browseCtrMedian: 4.2,
      searchCtrMedian: null,
      holdMedian: 40,
      durationMedianS: 600,
    },
  });
  assert.ok(!on.claims.some((claim) => claim.scope === "reference"));
  assert.ok(!on.claims.some((claim) => claim.id.startsWith("reference:")));
});

test("RL23 Memory OFF still accepts attached reference claims", () => {
  const off = assembleIntelligence({
    channelId: "owned-channel",
    memoryOn: false,
    facts: null,
  });
  const merged = withAttachedReferences(off, referenceItemsToClaims([item()]));
  assert.equal(off.memoryOn, false);
  assert.ok(merged.claims.some((claim) => claim.scope === "reference"));
  assert.ok(!merged.claims.some((claim) => claim.scope === "channel"));
});
