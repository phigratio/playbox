// Team and password checks against a running dev server with seeded local accounts (T-03).
// Creates throwaway @local.test accounts. Run: node scripts/team-check.mjs   env: API_URL (default http://localhost:3001)
import assert from "node:assert/strict";
import fs from "node:fs";
import "./test-client-ip.mjs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env.server", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const API = process.env.API_URL ?? "http://localhost:3001";
async function login(role) {
  const r = await fetch(`${API}/auth/email/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: env[`PLAYBOX_SEED_${role}_EMAIL`], password: env[`PLAYBOX_SEED_${role}_PASSWORD`] }) });
  const b = await r.json(); if (!b.sessionId) throw new Error(`${role} login failed: ${JSON.stringify(b)}`); return b.sessionId;
}
async function op(name, args, session) {
  const r = await fetch(`${API}/operations/${name}`, { method: "POST", headers: { "content-type": "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}) }, body: JSON.stringify({ json: args ?? null }) });
  const b = await r.json().catch(() => ({})); return { status: r.status, data: b.json, body: b };
}
const rawLogin = async (email, password) => { const r = await fetch(`${API}/auth/email/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const me = async (s) => (await fetch(`${API}/auth/me`, { headers: { authorization: `Bearer ${s}` } })).status;
const step = (m) => console.log("ok -", m);
const admin = await login("ADMIN"), staff = await login("STAFF"), cust = await login("CUSTOMER");

let r = await op("list-team", null, admin); assert.equal(r.status, 200); const self = r.data.find((u) => u.isSelf); assert.ok(self && r.data.length >= 3); step(`admin lists ${r.data.length} users`);
assert.equal((await op("list-team", null, staff)).status, 403); assert.equal((await op("list-team", null, cust)).status, 403); assert.equal((await op("list-team", null)).status, 403); step("staff/customer/anon blocked from team");
assert.equal((await op("set-user-role", { userId: self.id, role: "STAFF" }, admin)).status, 409); assert.equal((await op("set-user-disabled", { userId: self.id, disabled: true }, admin)).status, 409); step("admin cannot demote or deactivate self");

const email = `t03-${Date.now()}@local.test`;
r = await op("create-team-member", { email, role: "STAFF" }, admin); assert.equal(r.status, 200, JSON.stringify(r.body)); const temp = r.data.temporaryPassword; const memberId = r.data.id; step("create member returns one-time password");
assert.equal((await op("create-team-member", { email, role: "STAFF" }, admin)).status, 409); assert.equal((await op("create-team-member", { email: "nope", role: "STAFF" }, admin)).status, 400); step("duplicate / invalid email rejected");
let l = await rawLogin(email, temp); assert.equal(l.status, 200); let s1 = l.body.sessionId; step("member signs in with temporary password");
const user = await (await fetch(`${API}/auth/me`, { headers: { authorization: `Bearer ${s1}` } })).json(); assert.equal(user.json?.mustChangePassword ?? user.mustChangePassword, true); step("mustChangePassword flag set");
assert.equal((await op("get-admin-overview", null, s1)).status, 200); step("new staff can open console");
assert.equal((await op("change-own-password", { currentPassword: "wrong-password-1", newPassword: "Brand new pass 42" }, s1)).status, 400); assert.equal((await op("change-own-password", { currentPassword: temp, newPassword: "short1" }, s1)).status, 400); step("wrong current / weak new password rejected");
const s1b = (await rawLogin(email, temp)).body.sessionId;
r = await op("change-own-password", { currentPassword: temp, newPassword: "Brand new pass 42" }, s1); assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(await me(s1), 401); assert.equal(await me(s1b), 401); step("password change ends all sessions");
assert.equal((await rawLogin(email, temp)).status, 401); l = await rawLogin(email, "Brand new pass 42"); assert.equal(l.status, 200); s1 = l.body.sessionId; step("old password rejected, new works");
assert.equal((await (await fetch(`${API}/auth/me`, { headers: { authorization: `Bearer ${s1}` } })).json()).json?.mustChangePassword, false); step("mustChangePassword cleared");

r = await op("reset-user-password", { userId: memberId }, admin); assert.equal(r.status, 200); assert.equal(await me(s1), 401); assert.equal((await rawLogin(email, r.data.temporaryPassword)).status, 200); step("admin reset: sessions ended, new temp works");
const s2 = (await rawLogin(email, r.data.temporaryPassword)).body.sessionId;
r = await op("set-user-disabled", { userId: memberId, disabled: true }, admin); assert.equal(r.status, 200); assert.equal(await me(s2), 401);
l = await rawLogin(email, (await op("reset-user-password", { userId: memberId }, admin)).data.temporaryPassword); assert.equal(l.status, 403, JSON.stringify(l)); step(`deactivated: signed out and login refused (${l.body.message})`);
await op("set-user-disabled", { userId: memberId, disabled: false }, admin); step("reactivated");

r = await op("set-user-role", { userId: memberId, role: "ADMIN" }, admin); assert.equal(r.status, 200);
const tempAdmin = (await op("reset-user-password", { userId: memberId }, admin)).data.temporaryPassword; const admin2 = (await rawLogin(email, tempAdmin)).body.sessionId;
assert.equal((await op("set-user-role", { userId: self.id, role: "STAFF" }, admin2)).status, 200); step("second admin can demote first (another admin remains)");
assert.equal((await op("set-user-role", { userId: memberId, role: "STAFF" }, admin)).status, 403); step("demoted admin lost admin rights immediately");
assert.equal((await op("set-user-role", { userId: self.id, role: "ADMIN" }, admin2)).status, 200);
assert.equal((await op("set-user-disabled", { userId: memberId, disabled: true }, admin)).status, 200); step("restored original admin, disabled test admin");
r = await op("set-user-role", { userId: self.id, role: "CUSTOMER" }, admin); assert.equal(r.status, 409); step("self-demotion still refused");

const signupEmail = `signup-${Date.now()}@local.test`;
const su = await fetch(`${API}/auth/email/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: signupEmail, password: "Signup pass 123" }) }); assert.equal(su.status, 200, await su.text());
r = await op("list-team", null, admin); assert.ok(r.data.some((u) => u.email === signupEmail && u.role === "CUSTOMER")); step("signup stores email on User (listed in Team)");
console.log("ALL T-03 API CHECKS PASSED");
