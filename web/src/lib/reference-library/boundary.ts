import type { IntelligenceClaim } from "../intelligence/types.ts";
import { OwnedReferenceBoundaryError } from "./errors.ts";
import {
  LIBRARY_PERSISTENCE_CAP,
  OWNED_CHANNEL_TABLES,
  REFERENCE_EVIDENCE_CLASS,
  type OwnedChannelTable,
  type ReferenceItemRecord,
} from "./types.ts";

export function wouldExceedLibraryCap(_count: number): false {
  void _count;
  return false;
}

export function assertPersistenceAllowed(count: number): void {
  if (LIBRARY_PERSISTENCE_CAP != null && count >= LIBRARY_PERSISTENCE_CAP) {
    throw new OwnedReferenceBoundaryError("Reference Library has no conceptual persistence cap.");
  }
  if (wouldExceedLibraryCap(count)) {
    throw new OwnedReferenceBoundaryError("Reference Library has no conceptual persistence cap.");
  }
}

export function isOwnedChannelTable(table: string): table is OwnedChannelTable {
  return (OWNED_CHANNEL_TABLES as readonly string[]).includes(table);
}

export function assertReferenceNotOwned(item: { evidenceClass?: string }): void {
  if (item.evidenceClass !== REFERENCE_EVIDENCE_CLASS) {
    throw new OwnedReferenceBoundaryError("Library items must be evidenceClass: reference.");
  }
}

export function refusePromoteToOwnedEvidence(item: ReferenceItemRecord): never {
  void item;
  throw new OwnedReferenceBoundaryError();
}

/** RL25 — ingest, Auto, a channel, or a collection must never write Identity. */
export function autoPromoteLibraryToIdentity(_input?: unknown): never {
  void _input;
  throw new OwnedReferenceBoundaryError(
    "A whole Library channel or collection cannot become Identity. Use as Thumbnail Style Reference on a specific thumbnail.",
  );
}

export function refuseReferenceWriteToOwnedTable(table: string): void {
  if (isOwnedChannelTable(table)) {
    throw new OwnedReferenceBoundaryError(
      `Reference Library must not write owned table ${table}.`,
    );
  }
}

const OWNED_PROVENANCE = new Set(["youtube_analytics", "teal_lesson", "teal_choice", "youtube_catalog"]);

export function assertReferenceClaims(claims: IntelligenceClaim[]): void {
  for (const claim of claims) {
    if (claim.scope !== "reference") {
      throw new OwnedReferenceBoundaryError("Reference claims must use scope: reference, never channel.");
    }
    if (claim.provenance.channelId) {
      throw new OwnedReferenceBoundaryError("Reference claims cannot bind owned channelId.");
    }
    if (OWNED_PROVENANCE.has(claim.provenance.sourceType)) {
      throw new OwnedReferenceBoundaryError(
        "Reference claims cannot carry owned Analytics, catalog, or lessons provenance.",
      );
    }
    if (/\bCTR\b|\blift\b|\+18%/i.test(claim.text)) {
      throw new OwnedReferenceBoundaryError("Reference claims must not invent or cite CTR/lift.");
    }
  }
}

export function withAttachedReferences(
  bundle: { claims: IntelligenceClaim[]; unknowns: IntelligenceClaim[] },
  referenceClaims: IntelligenceClaim[],
): { claims: IntelligenceClaim[]; unknowns: IntelligenceClaim[] } {
  assertReferenceClaims(referenceClaims);
  return {
    ...bundle,
    claims: [...bundle.claims, ...referenceClaims],
  };
}
