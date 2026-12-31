// Access-control regression checks against a Worker (preview by default).
// Each check states the status it must return. Exits non-zero on any mismatch.
// Tokens come from the environment and are never printed:
//   WORKER=... STUDENT_TOKEN=... FACULTY_TOKEN=... node scripts/security-smoke.mjs
const worker = process.env.WORKER || 'https://ciie-portal-api-preview.ciieklef.workers.dev';
const student = process.env.STUDENT_TOKEN;
const faculty = process.env.FACULTY_TOKEN; // a faculty account that has not completed MFA onboarding
if (!student || !faculty) {
  console.error('set STUDENT_TOKEN and FACULTY_TOKEN');
  process.exit(1);
}

const checks = [
  { name: 'anonymous cannot read dashboard', path: '/api/analytics/dashboard', token: null, want: 401 },
  { name: 'student cannot read dashboard', path: '/api/analytics/dashboard', token: student, want: 403 },
  { name: 'student cannot run mentor import plan', method: 'POST', path: '/api/admin/mentor/mappings/import/plan', token: student, body: { mode: 'add', rows: [{ row: 1, studentId: 'X', mentorEmail: 'a@b.c' }] }, want: 403 },
  { name: 'student cannot run mentor import apply', method: 'POST', path: '/api/admin/mentor/mappings/import/apply', token: student, body: { mode: 'add', rows: [{ row: 1, studentId: 'X' }], confirm: true }, want: 403 },
  { name: 'faculty without MFA onboarding is blocked from dashboard', path: '/api/analytics/dashboard', token: faculty, want: 403 },
  { name: 'forged token is rejected', path: '/api/auth/me', token: 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.invalid', want: 401 },
  { name: 'missing bearer is rejected', path: '/api/auth/me', token: '', want: 401 }
];

let failed = 0;
for (const c of checks) {
  const headers = { 'content-type': 'application/json' };
  if (c.token) headers.authorization = 'Bearer ' + c.token;
  const res = await fetch(worker + c.path, {
    method: c.method || 'GET',
    headers,
    body: c.body ? JSON.stringify(c.body) : undefined
  });
  const ok = res.status === c.want;
  if (!ok) failed++;
  console.log(JSON.stringify({ check: c.name, want: c.want, got: res.status, pass: ok }));
}
console.log(failed ? `FAILED ${failed}` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
