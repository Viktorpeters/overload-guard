import { test } from "node:test";
import assert from "node:assert/strict";
import { TokenBucket } from "../src/index.js";

test("allows the limit, then refuses with a Retry-After", () => {
  const b = new TokenBucket({ limit: 3, windowMs: 3000 });
  const t = 1_000_000;
  assert.ok(b.take("a", t).allowed);
  assert.ok(b.take("a", t).allowed);
  assert.ok(b.take("a", t).allowed);
  const d = b.take("a", t);
  assert.equal(d.allowed, false);
  assert.equal(d.retryAfterSeconds, 1);
});

test("refills over time and keeps clients separate", () => {
  const b = new TokenBucket({ limit: 2, windowMs: 2000 });
  const t = 0;
  b.take("a", t); b.take("a", t);
  assert.equal(b.take("a", t).allowed, false);
  assert.equal(b.take("b", t).allowed, true);
  assert.equal(b.take("a", t + 1000).allowed, true);
});

test("forgets the oldest client when full", () => {
  const b = new TokenBucket({ limit: 1, windowMs: 1000, maxKeys: 2 });
  b.take("a", 0); b.take("b", 0); b.take("c", 0);
  assert.equal(b.take("a", 0).allowed, true, "a was evicted, so it starts fresh");
});
