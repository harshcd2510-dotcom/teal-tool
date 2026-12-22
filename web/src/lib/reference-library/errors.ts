export class ReferenceLibraryError extends Error {
  readonly code: "not_found" | "forbidden" | "invalid" | "conflict" | "boundary" | "capped";

  constructor(
    message: string,
    code: "not_found" | "forbidden" | "invalid" | "conflict" | "boundary" | "capped",
  ) {
    super(message);
    this.name = "ReferenceLibraryError";
    this.code = code;
  }
}

export class OwnedReferenceBoundaryError extends ReferenceLibraryError {
  constructor(message = "Library items never become Memory, Identity, or Analytics evidence.") {
    super(message, "boundary");
    this.name = "OwnedReferenceBoundaryError";
  }
}
