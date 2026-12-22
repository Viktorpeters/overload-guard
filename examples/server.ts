/**
 * A demo API protected by overload-guard.
 *   GET /work     simulates 50 ms of database work behind the limiter
 *   GET /metrics  Prometheus metrics
 *   GET /healthz  liveness, never limited
 */
import express from "express";
import { Limiter, TokenBucket, prometheus, rateLimit, shedLoad } from "../src/index.js";

const PORT = Number(process.env.PORT ?? 3000);
const limiter = new Limiter({
  maxConcurrent: Number(process.env.MAX_CONCURRENT ?? 20),
  maxQueue: Number(process.env.MAX_QUEUE ?? 100),
  queueTimeoutMs: Number(process.env.QUEUE_TIMEOUT_MS ?? 2000),
  retryAfterSeconds: 2,
});
const perClient = new TokenBucket({ limit: Number(process.env.RATE_LIMIT ?? 1000), windowMs: 60_000 });

const app = express();
app.get("/healthz", (_req, res) => { res.json({ ok: true }); });
app.get("/metrics", (_req, res) => { res.type("text/plain").send(prometheus(limiter.stats())); });
app.use("/work", rateLimit(perClient), shedLoad(limiter));
app.get("/work", async (_req, res) => {
  await new Promise((r) => setTimeout(r, 50));
  res.json({ done: true });
});

const server = app.listen(PORT, () => console.log(`overload-guard demo on :${PORT}`));
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => process.exit(0)));
