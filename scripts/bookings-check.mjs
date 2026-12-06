// Booking list checks (T-13): paging, status filter, reference search, validation, access.
// Run against a dev server with seeded local accounts: node scripts/bookings-check.mjs   env: API_URL
import assert from "node:assert/strict";
import fs from "node:fs";
import "./test-client-ip.mjs";
const API = process.env.API_URL ?? "http://localhost:3001";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env.server", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
async function login(role) {
  const r = await fetch(`${API}/auth/email/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: env[`PLAYBOX_SEED_${role}_EMAIL`], password: env[`PLAYBOX_SEED_${role}_PASSWORD`] }) });
  const b = await r.json(); if (!b.sessionId) throw new Error(`${role} login failed`); return b.sessionId;
}
async function op(name, args, session) {
  const r = await fetch(`${API}/operations/${name}`, { method: "POST", headers: { "content-type": "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}) }, body: JSON.stringify({ json: args ?? null }) });
  const b = await r.json().catch(() => ({})); return { status: r.status, data: b.json };
}
const s = await login("STAFF");
const from = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date(Date.now() - 30 * 864e5));
const to = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date(Date.now() + 90 * 864e5));
const p1 = await op("list-bookings", { from, to, status: "all", page: 1 }, s);
assert.equal(p1.status, 200); console.log("total", p1.data.total, "page1", p1.data.bookings.length);
if (p1.data.total > 25) { const p2 = await op("list-bookings", { from, to, status: "all", page: 2 }, s); assert.equal(p2.data.bookings.length, Math.min(25, p1.data.total - 25)); assert.ok(!p2.data.bookings.some((b) => p1.data.bookings.some((a) => a.id === b.id))); console.log("page2 ok, disjoint"); }
const cancelled = await op("list-bookings", { from, to, status: "CANCELLED" }, s); assert.ok(cancelled.data.bookings.every((b) => b.status === "CANCELLED")); console.log("status filter ok", cancelled.data.total);
const ref = p1.data.bookings[0].id.slice(0, 8).toUpperCase(); const byRef = await op("list-bookings", { from, to, search: ref }, s); assert.ok(byRef.data.bookings.some((b) => b.id === p1.data.bookings[0].id)); console.log("reference search ok");
assert.equal((await op("list-bookings", { from: to, to: from }, s)).status, 400);
assert.equal((await op("list-bookings", { from: "2020-01-01", to: "2026-12-31" }, s)).status, 400);
assert.equal((await op("list-bookings", { from, to, status: "BOGUS" }, s)).status, 400);
assert.equal((await op("list-bookings", { from, to })).status, 403);
assert.equal((await op("list-bookings", { from, to }, await login("CUSTOMER"))).status, 403);
console.log("validation and access ok");
console.log("ALL BOOKING-LIST CHECKS PASSED");
