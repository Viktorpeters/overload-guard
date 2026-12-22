# overload-guard

[![CI](https://github.com/viktorpeters/overload-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/viktorpeters/overload-guard/actions/workflows/ci.yml)
[![Security](https://github.com/viktorpeters/overload-guard/actions/workflows/security.yml/badge.svg)](https://github.com/viktorpeters/overload-guard/actions/workflows/security.yml)
[![npm](https://img.shields.io/npm/v/overload-guard.svg)](https://www.npmjs.com/package/overload-guard)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**Keep a Node.js service fast when more people show up than it can serve.**

Bounded concurrency, a capped queue, instant `503` + `Retry-After` when full, per-client `429`s, and a client retry helper with exponential backoff and full jitter. Zero runtime dependencies. Written in TypeScript.

---

## The problem

Every server has a throughput ceiling, usually set by the database. Below it, everything is fine. Above it, an unprotected service does this:

1. Requests keep being accepted, so the queue grows.
2. Every request now waits behind the queue, so **everyone** gets slow, not just the extra users.
3. Clients time out and retry, adding even more load.
4. The service spends its time on requests whose users have already given up. It collapses.

The fix is not "be faster". It is to **accept only what you can serve well, and refuse the rest quickly and honestly**, so clients back off and come back.

```mermaid
flowchart LR
  R[Incoming request] --> RL{Per-client<br/>rate limit}
  RL -- over limit --> T429[429 + Retry-After]
  RL -- ok --> L{Free slot?}
  L -- yes --> W[Handle request]
  L -- no --> Q{Queue full?}
  Q -- no --> WAIT[Wait in FIFO queue<br/>up to queueTimeoutMs] --> W
  Q -- yes --> T503[503 + Retry-After<br/>in microseconds]
  WAIT -- timed out --> T503
```

## Install

```bash
npm install overload-guard
```

## Quick start (Express)

```ts
import express from "express";
import { Limiter, TokenBucket, shedLoad, rateLimit, prometheus } from "overload-guard";

const limiter = new Limiter({
  maxConcurrent: 20,     // what your database can actually do at once
  maxQueue: 100,         // how many may wait; beyond this, refuse at once
  queueTimeoutMs: 2000,  // nobody waits longer than a user would
  retryAfterSeconds: 2,
});

const app = express();
app.get("/metrics", (_req, res) => res.type("text/plain").send(prometheus(limiter.stats())));
app.use("/api", rateLimit(new TokenBucket({ limit: 120, windowMs: 60_000 })), shedLoad(limiter));
```

## Without a framework

```ts
import { Limiter, OverloadError } from "overload-guard";

const limiter = new Limiter({ maxConcurrent: 10, maxQueue: 50 });

try {
  const user = await limiter.run(() => db.users.findUnique({ where: { id } }));
} catch (err) {
  if (err instanceof OverloadError) {
    // err.reason: "queue_full" | "queue_timeout", err.retryAfterSeconds
  }
}
```

## The client side: retry without causing a storm

When thousands of clients get a `503` at the same moment and all retry after exactly 1 second, they hit the recovering server together and knock it over again. **Full jitter** spreads them out: each waits a random time between 0 and `min(maxMs, baseMs × 2^attempt)`.

```ts
import { fetchWithRetry, retry } from "overload-guard";

// Retries 429/502/503/504 and network errors, honours Retry-After, adds jitter.
const res = await fetchWithRetry("https://api.example.com/login", { method: "POST" }, { retries: 4 });

// Or wrap anything:
await retry(() => sendSms(phone), { retries: 3, baseMs: 250, shouldRetry: (e) => isTransient(e) });
```

## API

| Export | What it does |
|---|---|
| `new Limiter({ maxConcurrent, maxQueue, queueTimeoutMs?, retryAfterSeconds? })` | Bounded-concurrency gate with a capped FIFO queue. `run(fn)`, `stats()`. |
| `OverloadError` | Thrown when full. Has `reason` and `retryAfterSeconds`. |
| `new TokenBucket({ limit, windowMs, maxKeys? })` | Per-key token bucket. `take(key)` returns `{ allowed, remaining, retryAfterSeconds }`. |
| `shedLoad(limiter)` | Express middleware: holds the slot until the response finishes, `503` when full. |
| `rateLimit(bucket, keyOf?)` | Express middleware: per-client `429` with `Retry-After`. |
| `retry(fn, options)` | Exponential backoff with full jitter, honours server hints. |
| `fetchWithRetry(url, init, options)` | `fetch` that retries the right statuses. |
| `backoffDelay(attempt, baseMs, maxMs)` | The jitter formula on its own. |
| `parseRetryAfter(header)` | Seconds or HTTP-date to milliseconds. |
| `prometheus(stats)` | Prometheus text for `/metrics`. |

## Choosing the numbers

- **`maxConcurrent`**: measure, don't guess. Load test one endpoint and find the concurrency where p95 latency starts to climb. If one request costs ~1 ms of database time and the database has 4 cores, roughly 4 truly parallel queries is the real ceiling; a bit more than that hides network wait.
- **`maxQueue`**: `maxConcurrent × (acceptable wait ÷ average request time)`. For 20 slots, 50 ms requests and a 2 s acceptable wait: `20 × 40 = 800`.
- **`queueTimeoutMs`**: shorter than your client's timeout. Work that finishes after the user left is pure waste.

## Run the demo

```bash
docker compose up --build                     # API on http://localhost:3000
docker compose --profile bench run --rm k6    # 500 virtual users against /work
curl -s localhost:3000/metrics
```

Without Docker: `npm install && npm run example`.

A quick taste with 2 slots and a queue of 2, firing 12 requests at once:

```text
503 503 503 503 503 503 503 503 200 200 200 200
overload_guard_completed_total 4
overload_guard_rejected_queue_full_total 8
```

Four requests were served at full speed. Eight were told, in under a millisecond, to come back in 2 seconds. Nobody waited in a queue they could never leave.

## Load test

[`bench/k6-overload.js`](bench/k6-overload.js) ramps to 500 virtual users. Its thresholds **fail the CI build** if:

- accepted requests get slow (`p95 > 1s`), or
- refusals stop being instant (`503 p95 > 50ms`), or
- any response is neither a `200` nor a polite `503` with `Retry-After`.

## CI/CD

| Workflow | Runs on | What it does |
|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | every push and PR | Lint, type-check, tests on Node 20 and 22, build, `npm pack` check, Docker build with layer cache, **k6 load test against the container** with thresholds as a gate. |
| [`security.yml`](.github/workflows/security.yml) | push, PR, weekly | **gitleaks** secret scan over full history, **CodeQL**, `npm audit` on production deps, **Trivy** container scan (fails on fixable HIGH/CRITICAL). |
| [`release.yml`](.github/workflows/release.yml) | tag `v*.*.*` | Checks the tag matches `package.json`, publishes to npm **with provenance**, pushes semver-tagged images to GHCR, writes release notes. |
| [`dependabot.yml`](.github/dependabot.yml) | weekly | npm, GitHub Actions and Docker base image updates. |

The Docker image is multi-stage (compile with the full toolchain, ship only what runs), runs as the non-root `node` user, uses `tini` as PID 1 for clean signal handling, and has a `HEALTHCHECK`.

## Scaling past one instance

`Limiter` protects one process, which is exactly what you want: each instance sheds load based on its own capacity. `TokenBucket` is in memory, so with several instances a client's limit is per instance. For a global limit, keep the same token-bucket logic in Redis (one `EVAL` per request) behind the same interface.

## Development

```bash
npm install
npm test          # node:test, 16 tests
npm run lint
npm run typecheck
npm run build
```

## License

[MIT](LICENSE) © Victor Ajayi
