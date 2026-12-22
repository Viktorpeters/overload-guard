export interface RetryOptions {
  /** Attempts after the first one. */
  retries?: number;
  /** First backoff, in milliseconds. */
  baseMs?: number;
  /** Longest single wait, in milliseconds. */
  maxMs?: number;
  /** Decides whether an error is worth retrying. Default: always. */
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  /** Reads a server's Retry-After hint from an error, in milliseconds. */
  retryAfterMs?: (err: unknown) => number | undefined;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * "Full jitter" exponential backoff: wait a random time between 0 and
 * min(maxMs, baseMs * 2^attempt). Spreading retries randomly stops a crowd of
 * clients from hitting a recovering server at the same instant (a retry storm).
 */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number, random: () => number = Math.random): number {
  const ceiling = Math.min(maxMs, baseMs * 2 ** attempt);
  return Math.floor(random() * ceiling);
}

export async function retry<T>(fn: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const { retries = 4, baseMs = 200, maxMs = 10_000, shouldRetry = () => true, retryAfterMs, sleep = defaultSleep, random = Math.random } = options;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= retries || !shouldRetry(err, attempt)) throw err;
      const hinted = retryAfterMs?.(err);
      // Honour the server's hint, but still add jitter so clients don't return in lockstep.
      const wait = hinted !== undefined ? hinted + backoffDelay(0, baseMs, maxMs, random) : backoffDelay(attempt, baseMs, maxMs, random);
      await sleep(Math.min(wait, maxMs * 2));
    }
  }
}

/** Parses an HTTP Retry-After header (seconds or an HTTP date) into milliseconds. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

export class HttpStatusError extends Error {
  constructor(readonly status: number, readonly retryAfterMs?: number) {
    super(`HTTP ${status}`);
    this.name = "HttpStatusError";
  }
}

/**
 * fetch() that retries 429, 502, 503 and 504 and network errors, with full
 * jitter, honouring Retry-After. Other statuses come back as they are.
 */
export async function fetchWithRetry(input: string | URL, init?: RequestInit, options: Omit<RetryOptions, "shouldRetry" | "retryAfterMs"> = {}): Promise<Response> {
  const retryable = new Set([429, 502, 503, 504]);
  return retry(
    async () => {
      const res = await fetch(input, init);
      if (retryable.has(res.status)) throw new HttpStatusError(res.status, parseRetryAfter(res.headers.get("retry-after")));
      return res;
    },
    {
      ...options,
      shouldRetry: (err) => err instanceof HttpStatusError || err instanceof TypeError,
      retryAfterMs: (err) => (err instanceof HttpStatusError ? err.retryAfterMs : undefined),
    },
  );
}
