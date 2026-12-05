// Concurrency check against a running server and real Postgres (T-04 / QA probe Q10).
// Fires N simultaneous anonymous bookings for the same slot of a 1-unit service; exactly one may succeed.
// With seeded local accounts in .env.server it also races staff actions: walk-ins on the same 1-unit
// service, double check-in of one booking, and double check-out / double payment of one visit.
// Run: node scripts/race-check.mjs   env: API_URL (default http://localhost:3001), RACE_SERVICE (default seed-vr), RACE_N (default 12)
import fs from "node:fs";
import "./test-client-ip.mjs";
const API = process.env.API_URL ?? "http://localhost:3001";
const serviceId = process.env.RACE_SERVICE ?? "seed-vr";
const N = Number(process.env.RACE_N ?? 12);

let session = null;
const call = async (op, args) => {
  const res = await fetch(`${API}/operations/${op}`, { method: "POST", headers: { "content-type": "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}) }, body: JSON.stringify({ json: args }) });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
};

// Pick a random day 20–80 days out that still has an open slot, so repeated runs do not collide.
let date, slot;
for (let attempt = 0; attempt < 20 && !slot; attempt++) {
  const d = new Date(Date.now() + (20 + Math.floor(Math.random() * 60)) * 864e5);
  date = d.toISOString().slice(0, 10);
  const { status, body } = await call("get-available-slots", { date, partySize: 1, serviceId, units: 1 });
  if (status !== 200) throw new Error(`slots query failed: ${status} ${JSON.stringify(body)}`);
  slot = body.json.slots.find((s) => s.spotsLeft === body.json.service.capacity);
  if (slot && body.json.service.capacity !== 1) throw new Error(`${serviceId} must have capacity 1 for this check (has ${body.json.service.capacity})`);
}
if (!slot) throw new Error("no free slot found");

const results = await Promise.all(Array.from({ length: N }, (_, i) => call("create-booking", {
  name: `Race ${i}`, phone: `+8801${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`, date, startTime: slot.startTime, partySize: 1, serviceId, units: 1,
})));
const ok = results.filter((r) => r.status === 200).length;
const conflicts = results.filter((r) => r.status === 409).length;
const other = results.filter((r) => r.status !== 200 && r.status !== 409).map((r) => `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
console.log(`${serviceId} ${date} ${slot.startTime}: ${N} concurrent requests -> ${ok} booked, ${conflicts} rejected (409)${other.length ? `, other: ${other.join(" | ")}` : ""}`);
let failed = ok !== 1 || other.length > 0;
console.log(failed ? "FAIL: expected exactly one booking" : "PASS: no overbooking");

const envFile = new URL("../.env.server", import.meta.url);
const env = fs.existsSync(envFile) ? Object.fromEntries(fs.readFileSync(envFile, "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])) : {};
if (env.PLAYBOX_SEED_USERS === "true") {
  const login = await fetch(`${API}/auth/email/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: env.PLAYBOX_SEED_STAFF_EMAIL, password: env.PLAYBOX_SEED_STAFF_PASSWORD }) });
  session = (await login.json()).sessionId;
  if (!session) throw new Error("staff login failed");
  const expectOne = (label, rs, okStatus = 200) => {
    const n = rs.filter((r) => r.status === okStatus).length;
    const bad = rs.filter((r) => r.status >= 500);
    const pass = n === 1 && !bad.length;
    failed ||= !pass;
    console.log(`${pass ? "PASS" : "FAIL"}: ${label}: ${n}/${rs.length} succeeded${bad.length ? `, ${bad.length} server errors` : ""}`);
    return rs.find((r) => r.status === okStatus)?.body?.json;
  };
  const overview = await call("get-admin-overview", null);
  const busy = overview.body.json.visits.filter((v) => !v.checkOutAt && v.serviceId === serviceId).reduce((t, v) => t + v.units, 0);
  if (busy) console.log(`SKIP: walk-in race, ${serviceId} already has ${busy} active unit(s)`);
  let walkIn = null;
  if (!busy) walkIn = expectOne(`concurrent walk-ins on ${serviceId}`, await Promise.all(Array.from({ length: N }, (_, i) => call("check-in-guest", { name: `Race walk-in ${i}`, partySize: 1, serviceId, units: 1 }))));
  if (walkIn) {
    expectOne("concurrent check-outs of one visit", await Promise.all(Array.from({ length: 6 }, () => call("check-out-guest", { visitId: walkIn.id }))));
    expectOne("concurrent payments of one visit", await Promise.all(Array.from({ length: 6 }, () => call("mark-visit-paid", { visitId: walkIn.id }))));
  }
  // A booking can only be checked in on its day, shortly before it starts (T-11). Temporarily open the cafe
  // all day with a wide check-in window (as admin), book the next slot, race the check-ins, then restore.
  const adminLogin = await fetch(`${API}/auth/email/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: env.PLAYBOX_SEED_ADMIN_EMAIL, password: env.PLAYBOX_SEED_ADMIN_PASSWORD }) });
  const adminSession = (await adminLogin.json()).sessionId;
  const staffSession = session;
  session = adminSession;
  const original = (await call("get-admin-overview", null)).body.json.settings;
  try {
    await call("update-cafe-settings", { ...original, openingTime: "00:00", closingTime: "23:45", checkInEarlyMinutes: 240 });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: original.timeZone }).format(new Date());
    const slots = await call("get-available-slots", { date: today, partySize: 1, serviceId: "default-pc", units: 1 });
    const nextSlot = slots.body.json.slots[0];
    session = staffSession;
    if (!nextSlot) console.log("SKIP: double check-in race, no slot left today");
    else {
      const booking = (await call("create-phone-booking", { name: "Race check-in", phone: "01700000999", date: today, startTime: nextSlot.startTime, partySize: 1, serviceId: "default-pc", units: 1 })).body.json;
      const visit = expectOne("concurrent check-ins of one booking", await Promise.all(Array.from({ length: 6 }, () => call("check-in-guest", { bookingId: booking.id }))));
      if (visit) { await call("check-out-guest", { visitId: visit.id }); await call("mark-visit-paid", { visitId: visit.id }); }
    }
  } finally {
    session = adminSession;
    await call("update-cafe-settings", original);
    session = staffSession;
  }
}
process.exit(failed ? 1 : 0);
