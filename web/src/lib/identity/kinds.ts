export const IDENTITY_KINDS = ["front", "three_quarter", "smile"] as const;
export type IdentityKind = (typeof IDENTITY_KINDS)[number];
