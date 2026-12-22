import { OverloadError } from "./errors.js";

export interface LimiterOptions {
  /** How many tasks may run at the same time. Size this to what your database or CPU can actually do. */
  maxConcurrent: number;
  /** How many tasks may wait. Beyond this, new work is refused at once instead of piling up. */
  maxQueue: number;
  /** A task that waits longer than this is refused. The user would have given up anyway. */
  queueTimeoutMs?: number;
  /** The Retry-After hint sent with a refusal, in seconds. */
  retryAfterSeconds?: number;
}

export interface LimiterStats {
  running: number;
  queued: number;
  completed: number;
  failed: number;
  rejectedQueueFull: number;
  rejectedTimeout: number;
  maxConcurrent: number;
  maxQueue: number;
}

interface Waiter {
  start: () => void;
  timer?: NodeJS.Timeout;
}

/**
 * A bounded-concurrency gate with a capped FIFO queue.
 *
 * Why: without a cap, every request is accepted, the database queue grows,
 * every request gets slower, clients time out and retry, and the service
 * collapses under its own backlog. With a cap, the work that is accepted
 * stays fast and the rest is told, quickly and honestly, to come back later.
 */
export class Limiter {
  private running = 0;
  private readonly queue: Waiter[] = [];
  private readonly opts: Required<LimiterOptions>;
  private counters = { completed: 0, failed: 0, rejectedQueueFull: 0, rejectedTimeout: 0 };

  constructor(options: LimiterOptions) {
    if (!Number.isInteger(options.maxConcurrent) || options.maxConcurrent < 1) throw new RangeError("maxConcurrent must be a positive integer");
    if (!Number.isInteger(options.maxQueue) || options.maxQueue < 0) throw new RangeError("maxQueue must be zero or a positive integer");
    this.opts = { queueTimeoutMs: 5_000, retryAfterSeconds: 2, ...options };
  }

  /** Runs fn when a slot is free, or throws OverloadError if the service is full. */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      const out = await fn();
      this.counters.completed++;
      return out;
    } catch (err) {
      this.counters.failed++;
      throw err;
    } finally {
      this.release();
    }
  }

  stats(): LimiterStats {
    return { running: this.running, queued: this.queue.length, ...this.counters, maxConcurrent: this.opts.maxConcurrent, maxQueue: this.opts.maxQueue };
  }

  private acquire(): Promise<void> {
    if (this.running < this.opts.maxConcurrent) {
      this.running++;
      return Promise.resolve();
    }
    if (this.queue.length >= this.opts.maxQueue) {
      this.counters.rejectedQueueFull++;
      return Promise.reject(new OverloadError("queue_full", this.opts.retryAfterSeconds));
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        start: () => {
          if (waiter.timer) clearTimeout(waiter.timer);
          this.running++;
          resolve();
        },
      };
      waiter.timer = setTimeout(() => {
        const i = this.queue.indexOf(waiter);
        if (i !== -1) this.queue.splice(i, 1);
        this.counters.rejectedTimeout++;
        reject(new OverloadError("queue_timeout", this.opts.retryAfterSeconds));
      }, this.opts.queueTimeoutMs);
      this.queue.push(waiter);
    });
  }

  private release(): void {
    this.running--;
    const next = this.queue.shift();
    if (next) next.start();
  }
}
