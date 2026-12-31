// Times one mentor-mapping import against a Worker (preview by default).
// Usage: WORKER=https://... TOKEN=<admin access token> node scripts/bench-import.mjs <rows> <mentorEmail>
// Set CLIENT_KEY to test idempotent retries: the same key returns the stored run.
// The token is read from the environment and never written to disk or printed.
const [, , countArg, mentorEmail = 'mentor.test@example.test'] = process.argv;
const count = Number(countArg);
const worker = process.env.WORKER || 'https://ciie-portal-api-preview.ciieklef.workers.dev';
const token = process.env.TOKEN;
if (!token || !count) {
  console.error('usage: TOKEN=... node scripts/bench-import.mjs <rows> [mentorEmail]');
  process.exit(1);
}

const rows = Array.from({ length: count }, (_, i) => {
  const n = String(i + 1).padStart(4, '0');
  const batch = ['Y23', 'Y24', 'Y25'][(i + 1) % 3 === 0 ? 0 : (i + 1) % 3 === 1 ? 1 : 2];
  return { row: i + 2, studentId: 'SYN' + n, studentName: 'Synthetic Student ' + n, batch, mentorEmail };
});

async function call(path, body) {
  const t0 = performance.now();
  const res = await fetch(worker + '/api/admin/mentor/mappings/import' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify(body)
  });
  const ms = Math.round(performance.now() - t0);
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ms, json };
}

const base = { fileName: `bench-${count}.xlsx`, mode: 'add', replaceBatches: [], rows, ...(process.env.CLIENT_KEY ? { clientKey: process.env.CLIENT_KEY } : {}) };
const plan = await call('/plan', base);
console.log(JSON.stringify({ step: 'plan', rows: count, status: plan.status, ms: plan.ms, writes: plan.json.writes, summary: plan.json.summary }));
const apply = await call('/apply', { ...base, confirm: true });
console.log(JSON.stringify({ step: 'apply', rows: count, status: apply.status, ms: apply.ms, runId: apply.json.runId ?? apply.json.run?.id ?? null, body: apply.status >= 300 ? apply.json : undefined }));
