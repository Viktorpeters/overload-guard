import type { NextFunction, Request, Response, RequestHandler } from "express";
import { Limiter } from "./limiter.js";
import { OverloadError } from "./errors.js";
import { TokenBucket } from "./rate-limit.js";

/**
 * Express middleware: holds each request in the limiter until the response
 * finishes. When full, answers 503 with Retry-After in microseconds of work
 * instead of letting the request rot in a queue.
 */
export function shedLoad(limiter: Limiter): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    limiter
      .run(
        () =>
          new Promise<void>((done) => {
            res.once("finish", done);
            res.once("close", done);
            next();
          }),
      )
      .catch((err: unknown) => {
        if (err instanceof OverloadError && !res.headersSent) {
          res.setHeader("Retry-After", String(err.retryAfterSeconds));
          res.status(503).json({ error: "overloaded", reason: err.reason, retryAfterSeconds: err.retryAfterSeconds });
          return;
        }
        if (!res.headersSent) next(err);
      });
  };
}

/** Express middleware: per-client 429 with Retry-After and RateLimit headers. */
export function rateLimit(bucket: TokenBucket, keyOf: (req: Request) => string = (req) => req.ip ?? "unknown"): RequestHandler {
  return (req, res, next) => {
    const d = bucket.take(keyOf(req));
    res.setHeader("RateLimit-Remaining", String(d.remaining));
    if (d.allowed) return next();
    res.setHeader("Retry-After", String(d.retryAfterSeconds));
    res.status(429).json({ error: "rate_limited", retryAfterSeconds: d.retryAfterSeconds });
  };
}
