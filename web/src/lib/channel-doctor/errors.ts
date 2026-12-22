export class ChannelDoctorError extends Error {
  readonly code: "not_found" | "forbidden" | "unconfigured";

  constructor(message: string, code: "not_found" | "forbidden" | "unconfigured") {
    super(message);
    this.name = "ChannelDoctorError";
    this.code = code;
  }
}
