// k6 run bench/k6-overload.js  (BASE_URL defaults to http://localhost:3000)
// Ramps to 500 virtual users against /work. Expect: fast 200s for accepted
// work, instant 503s with Retry-After for the rest, and no latency collapse.
import http from "k6/http";
import { check } from "k6";
import { Rate, Trend } from "k6/metrics";

const BASE = __ENV.BASE_URL || "http://localhost:3000";
const shed = new Rate("shed_rate");
const okLatency = new Trend("ok_latency", true);

export const options = {
  stages: [
    { duration: "15s", target: 50 },
    { duration: "30s", target: 500 },
    { duration: "15s", target: 0 },
  ],
  thresholds: {
    ok_latency: ["p(95)<1000"],          // accepted work stays fast
    "http_req_duration{status:503}": ["p(95)<50"], // refusals are instant
    checks: ["rate>0.99"],
  },
};

export default function () {
  const res = http.get(`${BASE}/work`);
  shed.add(res.status === 503);
  if (res.status === 200) okLatency.add(res.timings.duration);
  check(res, {
    "200 or a polite 503": (r) => r.status === 200 || (r.status === 503 && r.headers["Retry-After"] !== undefined),
  });
}
