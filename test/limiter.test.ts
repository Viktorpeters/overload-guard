import { test } from "node:test";
import assert from "node:assert/strict";
import { Limiter, OverloadError } from "../src/index.js";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("never runs more than maxConcurrent at once", async () => {
  const limiter = new Limiter({ maxConcurrent: 3, maxQueue: 100 });
  let live = 0;
  let peak = 0;
  await Promise.all(
    Array.from({ length: 30 }, () =>
      limiter.run(async () => {
        live++;
        peak = Math.max(peak, live);
        await wait(5);
        live--;
      }),
    ),
  );
  assert.equal(peak, 3);
  assert.equal(limiter.stats().completed, 30);
});

test("refuses at once when the queue is full", async () => {
  const limiter = new Limiter({ maxConcurrent: 1, maxQueue: 1, retryAfterSeconds: 7 });
  const slow = () => limiter.run(() => wait(50));
  const results = await Promise.allSettled([slow(), slow(), slow()]);
  const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  assert.equal(rejected.length, 1);
  assert.ok(rejected[0]!.reason instanceof OverloadError);
  assert.equal(rejected[0]!.reason.reason, "queue_full");
  assert.equal(rejected[0]!.reason.retryAfterSeconds, 7);
});

test("refuses work that waits longer than queueTimeoutMs", async () => {
  const limiter = new Limiter({ maxConcurrent: 1, maxQueue: 10, queueTimeoutMs: 20 });
  const results = await Promise.allSettled([limiter.run(() => wait(80)), limiter.run(() => wait(1))]);
  assert.equal(results[0]!.status, "fulfilled");
  assert.equal(results[1]!.status, "rejected");
  assert.equal(limiter.stats().rejectedTimeout, 1);
});

test("a failing task frees its slot", async () => {
  const limiter = new Limiter({ maxConcurrent: 1, maxQueue: 5 });
  await assert.rejects(limiter.run(async () => { throw new Error("boom"); }));
  assert.equal(await limiter.run(async () => 42), 42);
  assert.equal(limiter.stats().failed, 1);
  assert.equal(limiter.stats().running, 0);
});

test("rejects invalid options", () => {
  assert.throws(() => new Limiter({ maxConcurrent: 0, maxQueue: 1 }), RangeError);
});
