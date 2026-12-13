// Simple load test: node scripts/loadtest.mjs <url> <total> <concurrency>
// Reports status counts and latency percentiles. Use only on systems you own.
const [url = 'https://ciie-portal-api.ciieklef.workers.dev/api/health', total = '500', conc = '50'] = process.argv.slice(2);
const N = Number(total), C = Number(conc);
const times = [];
const status = {};
let next = 0;
async function worker() {
  while (next < N) {
    next++;
    const t0 = performance.now();
    try {
      const r = await fetch(url);
      status[r.status] = (status[r.status] || 0) + 1;
      await r.arrayBuffer();
    } catch {
      status['network_error'] = (status['network_error'] || 0) + 1;
    }
    times.push(performance.now() - t0);
  }
}
const start = performance.now();
await Promise.all(Array.from({ length: C }, worker));
const secs = (performance.now() - start) / 1000;
times.sort((a, b) => a - b);
const p = (q) => times[Math.min(times.length - 1, Math.floor(times.length * q))].toFixed(0);
console.log(JSON.stringify({ url, requests: N, concurrency: C, seconds: secs.toFixed(1), rps: (N / secs).toFixed(1), status, p50_ms: p(0.5), p95_ms: p(0.95), p99_ms: p(0.99) }, null, 2));
