// Rate-limit and lockout checks against a running dev server (T-06, S-03).
// Run: node scripts/ratelimit-check.mjs   env: API_URL (default http://localhost:3001)
import assert from "node:assert/strict";

const API = process.env.API_URL ?? "http://localhost:3001";
const post = async (path, body, ip) => {
  const res = await fetch(`${API}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(ip ? { "x-real-ip": ip } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, retryAfter: res.headers.get("retry-after"), body: await res.json().catch(() => ({})) };
};
const ip = () => `198.51.100.${1 + Math.floor(Math.random() * 254)}`;

// Test accounts are created by the seeded admin (verified, unlike public signup in production builds).
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env.server", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const adminSession = (await post("/auth/email/login", { email: env.PLAYBOX_SEED_ADMIN_EMAIL, password: env.PLAYBOX_SEED_ADMIN_PASSWORD }, ip())).body.sessionId;
if (!adminSession) throw new Error("admin login failed");
async function makeAccount(prefix) {
  const email = `${prefix}-${Date.now()}@local.test`;
  const res = await fetch(`${API}/operations/create-team-member`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${adminSession}`, "x-real-ip": ip() }, body: JSON.stringify({ json: { email, role: "CUSTOMER" } }) });
  const body = await res.json();
  if (res.status !== 200) throw new Error(`create account failed: ${JSON.stringify(body)}`);
  return { email, password: body.json.temporaryPassword };
}
const step = (message) => console.log("ok -", message);

// 1. Per-IP limit on login: 10 per minute, then 429 with Retry-After. Another IP is unaffected.
{
  const attacker = ip();
  const results = [];
  for (let i = 0; i < 12; i++) results.push(await post("/auth/email/login", { email: `nobody-${i}@local.test`, password: "wrong-pass-1" }, attacker));
  assert.deepEqual(results.slice(0, 10).map((r) => r.status), Array(10).fill(401));
  assert.equal(results[10].status, 429);
  assert.ok(Number(results[10].retryAfter) >= 1);
  step(`login per-IP limit: 10 x 401, then 429 (Retry-After ${results[10].retryAfter}s): "${results[10].body.message}"`);
  let other;
  do other = ip(); while (other === attacker);
  assert.equal((await post("/auth/email/login", { email: "nobody@local.test", password: "wrong-pass-1" }, other)).status, 401);
  step("a different client IP is not affected");
}

// 2. X-Real-IP is only honoured from a loopback/private peer; that is exercised implicitly above (the
//    test runs on loopback). From a public peer the socket address is used; see clientIp() in middleware.ts.

// 3. Per-account lockout: 5 wrong passwords (from different IPs) lock the account, even for the right password.
{
  const { email, password } = await makeAccount("lockout");
  assert.equal((await post("/auth/email/login", { email, password }, ip())).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await post("/auth/email/login", { email, password: `wrong-${i}-pass` }, ip())).status, 401);
  await new Promise((r) => setTimeout(r, 300)); // failures are recorded when each response finishes
  const locked = await post("/auth/email/login", { email, password }, ip());
  assert.equal(locked.status, 429, JSON.stringify(locked));
  step(`5 failures from 5 IPs lock the account; correct password then gets 429: "${locked.body.message}"`);
  const otherAccount = await post("/auth/email/login", { email: `still-open-${Date.now()}@local.test`, password: "whatever-1" }, ip());
  assert.equal(otherAccount.status, 401);
  step("other accounts are not locked");
}

// 4. A success resets the failure count.
{
  const { email, password } = await makeAccount("reset-count");
  for (let i = 0; i < 4; i++) await post("/auth/email/login", { email, password: `wrong-${i}-pass` }, ip());
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await post("/auth/email/login", { email, password }, ip())).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  for (let i = 0; i < 4; i++) assert.equal((await post("/auth/email/login", { email, password: `wrong-${i}-again` }, ip())).status, 401);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await post("/auth/email/login", { email, password }, ip())).status, 200);
  step("successful sign-in resets the failure count (4 + success + 4 never locks)");
}

// 5. Public booking: 10 per 10 minutes per IP.
{
  const client = ip();
  const statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await post("/operations/create-booking", { json: { name: "x" } }, client)).status);
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(400));
  assert.equal(statuses[10], 429);
  step("create-booking per-IP limit: 10 then 429");
}
console.log("ALL RATE-LIMIT CHECKS PASSED");
