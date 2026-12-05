// Booking anti-spam checks against a running dev server with seeded local accounts (T-09, S-04).
// Run: node scripts/spam-check.mjs   env: API_URL (default http://localhost:3001)
import assert from "node:assert/strict";
import fs from "node:fs";
import "./test-client-ip.mjs";

const API = process.env.API_URL ?? "http://localhost:3001";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env.server", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const op = async (name, args, session) => {
  const r = await fetch(`${API}/operations/${name}`, { method: "POST", headers: { "content-type": "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}) }, body: JSON.stringify({ json: args ?? null }) });
  const b = await r.json().catch(() => ({})); return { status: r.status, data: b.json, message: b.message };
};
const staff = (await (await fetch(`${API}/auth/email/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: env.PLAYBOX_SEED_STAFF_EMAIL, password: env.PLAYBOX_SEED_STAFF_PASSWORD }) })).json()).sessionId;
assert.ok(staff, "staff login");
const step = (m) => console.log("ok -", m);
const digits = String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
const local = `017${digits}`, intl = `+880 17${digits.slice(0, 4)}-${digits.slice(4)}`;

// Find 6 free PC slots over the next weeks (PC gaming has 12 units, so capacity never interferes).
const slots = [];
for (let d = 10; slots.length < 6 && d < 60; d++) {
  const date = new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
  const r = await op("get-available-slots", { date, partySize: 1, serviceId: "default-pc", units: 1 });
  for (const s of r.data?.slots ?? []) if (slots.length < 6 && !slots.some((x) => x.date === date)) slots.push({ date, startTime: s.startTime });
}
const book = (slot, phone, i) => op("create-booking", { name: `Spam check ${i}`, phone, date: slot.date, startTime: slot.startTime, partySize: 1, serviceId: "default-pc", units: 1 });

// 1. Sequential: 3 allowed (mixing local and international forms), the 4th is refused.
const seq = [];
for (let i = 0; i < 4; i++) seq.push(await book(slots[i], i % 2 ? intl : local, i));
assert.deepEqual(seq.slice(0, 3).map((r) => r.status), [200, 200, 200]);
assert.equal(seq[3].status, 429, JSON.stringify(seq[3]));
step(`per-phone cap: 3 booked, 4th refused (429): "${seq[3].message}"`);

// 2. Staff phone bookings are not capped.
const phoneBooking = await op("create-phone-booking", { name: "Spam check staff", phone: local, date: slots[4].date, startTime: slots[4].startTime, partySize: 1, serviceId: "default-pc", units: 1 }, staff);
assert.equal(phoneBooking.status, 200);
step("staff phone booking for the same number is still allowed");

// 3. Bulk cancel by phone (any format) cancels exactly this number's upcoming bookings.
const cancelled = await op("cancel-bookings-by-phone", { phone: intl }, staff);
assert.equal(cancelled.status, 200);
assert.equal(cancelled.data.cancelled, 4, JSON.stringify(cancelled));
step("bulk cancel cancelled the 3 online + 1 phone booking for that number");
assert.equal((await book(slots[5], local, 9)).status, 200);
step("after clean-up the number can book again");
assert.equal((await op("cancel-bookings-by-phone", { phone: local })).status, 403);
step("anonymous bulk cancel is refused");

// 4. Concurrent: 6 simultaneous online bookings for one fresh number on different days -> at most 3.
const fresh = `018${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const extra = [];
for (let d = 61; extra.length < 6 && d < 90; d++) {
  const date = new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
  const r = await op("get-available-slots", { date, partySize: 1, serviceId: "default-pc", units: 1 });
  if (r.data?.slots?.length) extra.push({ date, startTime: r.data.slots[0].startTime });
}
const concurrent = await Promise.all(extra.map((slot, i) => book(slot, fresh, `c${i}`)));
const ok = concurrent.filter((r) => r.status === 200).length;
assert.equal(ok, 3, concurrent.map((r) => r.status).join(","));
step(`6 concurrent bookings for one number on different days: exactly ${ok} accepted`);
await op("cancel-bookings-by-phone", { phone: fresh }, staff);
await op("cancel-bookings-by-phone", { phone: local }, staff);
console.log("ALL SPAM CHECKS PASSED");
