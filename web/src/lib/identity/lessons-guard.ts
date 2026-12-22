export class IdentityLessonWriteError extends Error {
  constructor(message = "Learnings cannot write Identity. Teal may suggest an update; the creator decides.") {
    super(message);
    this.name = "IdentityLessonWriteError";
  }
}

/** ID8 — lessons / choice-reads never UPDATE identity_fields. */
export function applyLessonToIdentity(): never {
  throw new IdentityLessonWriteError();
}

/** ID8 / CE22 — choice-loop reads never UPDATE identity_fields. */
export function applyChoiceReadToIdentity(): never {
  return applyLessonToIdentity();
}
