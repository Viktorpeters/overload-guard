import { test } from "node:test";
import assert from "node:assert/strict";
import { backoffDelay, parseRetryAfter, retry } from "../src/index.js";

test("backoff grows exponentially and is capped", () => {
  const top = () => 0.999999;
  assert.equal(backoffDelay(0, 100, 10_000, top), 99);
  assert.equal(backoffDelay(3, 100, 10_000, top), 799);
  assert.equal(backoffDelay(20, 100, 10_000, top), 9999);
  assert.equal(backoffDelay(5, 100, 10_000, () => 0), 0);
});

test("retries until success", async () => {
  const waits: number[] = [];
  let calls = 0;
  const out = await retry(async () => { if (++calls < 3) throw new Error("nope"); return "ok"; }, { sleep: async (ms) => { waits.push(ms); }, random: () => 0.5 });
  assert.equal(out, "ok");
  assert.equal(calls, 3);
  assert.deepEqual(waits, [100, 200]);
});

test("gives up after the retry budget", async () => {
  let calls = 0;
  await assert.rejects(retry(async () => { calls++; throw new Error("down"); }, { retries: 2, sleep: async () => {} }));
  assert.equal(calls, 3);
});

test("does not retry what shouldRetry refuses", async () => {
  let calls = 0;
  await assert.rejects(retry(async () => { calls++; throw new Error("400"); }, { shouldRetry: () => false, sleep: async () => {} }));
  assert.equal(calls, 1);
});

test("honours Retry-After and still adds jitter", async () => {
  const waits: number[] = [];
  let calls = 0;
  await retry(async () => { if (++calls < 2) throw new Error("busy"); }, { retryAfterMs: () => 2000, sleep: async (ms) => { waits.push(ms); }, random: () => 0.5 });
  assert.equal(waits[0], 2100);
});

test("parses Retry-After seconds and dates", () => {
  assert.equal(parseRetryAfter("3"), 3000);
  assert.equal(parseRetryAfter(new Date(10_000).toUTCString(), 4_000), 6000);
  assert.equal(parseRetryAfter("soon"), undefined);
  assert.equal(parseRetryAfter(null), undefined);
});
