import type { LimiterStats } from "./limiter.js";

/** Prometheus text exposition for a limiter, ready to serve from /metrics. */
export function prometheus(stats: LimiterStats, name = "overload_guard"): string {
  const g = (metric: string, help: string, type: "gauge" | "counter", value: number) =>
    `# HELP ${name}_${metric} ${help}\n# TYPE ${name}_${metric} ${type}\n${name}_${metric} ${value}\n`;
  return [
    g("running", "Tasks running now", "gauge", stats.running),
    g("queued", "Tasks waiting now", "gauge", stats.queued),
    g("max_concurrent", "Configured concurrency limit", "gauge", stats.maxConcurrent),
    g("max_queue", "Configured queue limit", "gauge", stats.maxQueue),
    g("completed_total", "Tasks completed", "counter", stats.completed),
    g("failed_total", "Tasks that threw", "counter", stats.failed),
    g("rejected_queue_full_total", "Tasks refused because the queue was full", "counter", stats.rejectedQueueFull),
    g("rejected_timeout_total", "Tasks refused after waiting too long", "counter", stats.rejectedTimeout),
  ].join("");
}
