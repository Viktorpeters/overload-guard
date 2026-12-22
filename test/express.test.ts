import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import { Limiter, TokenBucket, shedLoad, rateLimit } from "../src/index.js";

async function serve(app: express.Express) {
  const server = app.listen(0);
  await new Promise<void>((r) => server.once("listening", () => r()));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("sheds load with 503 and Retry-After when full", async () => {
  const app = express();
  app.use(shedLoad(new Limiter({ maxConcurrent: 1, maxQueue: 0, retryAfterSeconds: 3 })));
  app.get("/", async (_req, res) => { await new Promise((r) => setTimeout(r, 100)); res.send("ok"); });
  const s = await serve(app);
  try {
    const [a, b] = await Promise.all([fetch(s.url), fetch(s.url)]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 503]);
    const shed = a.status === 503 ? a : b;
    assert.equal(shed.headers.get("retry-after"), "3");
  } finally { await s.close(); }
});

test("rate limits one client with 429", async () => {
  const app = express();
  app.use(rateLimit(new TokenBucket({ limit: 2, windowMs: 60_000 })));
  app.get("/", (_req, res) => { res.send("ok"); });
  const s = await serve(app);
  try {
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await fetch(s.url)).status);
    assert.deepEqual(codes, [200, 200, 429]);
  } finally { await s.close(); }
});
