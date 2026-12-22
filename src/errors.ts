/** Thrown when the guard refuses work because the service is full. */
export class OverloadError extends Error {
  readonly retryAfterSeconds: number;
  readonly reason: "queue_full" | "queue_timeout";

  constructor(reason: "queue_full" | "queue_timeout", retryAfterSeconds: number) {
    super(reason === "queue_full" ? "Service is at capacity" : "Waited too long in the queue");
    this.name = "OverloadError";
    this.reason = reason;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
