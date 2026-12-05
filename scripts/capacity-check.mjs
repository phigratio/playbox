// Capacity-model checks against a running dev server with seeded local accounts (T-10: Q11, Q12, U19).
// Temporarily opens the cafe 00:00–23:45 so "now" is inside opening hours, then restores the settings.
// Run: node scripts/capacity-check.mjs   env: API_URL (default http://localhost:3001)
import assert from "node:assert/strict";
import fs from "node:fs";
import "./test-client-ip.mjs";

const API = process.env.API_URL ?? "http://localhost:3001";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env.server", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const op = async (name, args, session) => {
  const r = await fetch(`${API}/operations/${name}`, { method: "POST", headers: { "content-type": "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}) }, body: JSON.stringify({ json: args ?? null }) });
  const b = await r.json().catch(() => ({})); return { status: r.status, data: b.json, message: b.message };
};
const admin = (await (await fetch(`${API}/auth/email/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: env.PLAYBOX_SEED_ADMIN_EMAIL, password: env.PLAYBOX_SEED_ADMIN_PASSWORD }) })).json()).sessionId;
assert.ok(admin, "admin login");
const step = (m) => console.log("ok -", m);
const service = "seed-vr"; // 1 unit, 90-minute sessions

const overview = await op("get-admin-overview", null, admin);
const original = overview.data.settings;
const tz = original.timeZone;
const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((p) => [p.type, p.value]));
const today = `${parts.year}-${parts.month}-${parts.day}`;
const nowMin = Number(parts.hour) * 60 + Number(parts.minute);
if (nowMin > 21 * 60) { console.log("SKIP: too close to midnight for a same-day capacity check"); process.exit(0); }
const nextHour = `${String(Number(parts.hour) + 1).padStart(2, "0")}:00`;

const restore = async () => { await op("update-cafe-settings", original, admin); };
try {
  assert.equal((await op("update-cafe-settings", { ...original, openingTime: "00:00", closingTime: "23:45", slotMinutes: 60 }, admin)).status, 200);
  // Start from an empty VR room.
  for (const v of overview.data.activeVisits.filter((visit) => visit.serviceId === service)) { await op("check-out-guest", { visitId: v.id }, admin); await op("mark-visit-paid", { visitId: v.id }, admin); }

  // Q11: a booking that starts within the next 90 minutes blocks a walk-in.
  const booking = await op("create-booking", { name: "Capacity booking", phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, date: today, startTime: nextHour, partySize: 1, serviceId: service, units: 1 });
  assert.equal(booking.status, 200, JSON.stringify(booking));
  const blocked = await op("check-in-guest", { name: "Capacity walk-in", partySize: 1, serviceId: service, units: 1 }, admin);
  assert.equal(blocked.status, 409, JSON.stringify(blocked));
  step(`walk-in refused because the unit is booked at ${nextHour}: "${blocked.message}"`);

  // Cancelling the booking frees the unit for the walk-in.
  assert.equal((await op("update-booking-status", { bookingId: booking.data.id, status: "CANCELLED" }, admin)).status, 200);
  const walkIn = await op("check-in-guest", { name: "Capacity walk-in", partySize: 1, serviceId: service, units: 1 }, admin);
  assert.equal(walkIn.status, 200, JSON.stringify(walkIn));
  step("after cancelling, the walk-in is seated");

  // Q12: online availability now hides the slots the walk-in occupies (90 minutes from now).
  const slots = await op("get-available-slots", { date: today, partySize: 1, serviceId: service, units: 1 });
  const starts = slots.data.slots.map((s) => s.startTime);
  assert.ok(!starts.includes(nextHour), `slot ${nextHour} should be hidden: ${starts.join(",")}`);
  // The walk-in holds the room until ceil15(check-in + 90 min); every listed slot must start at or after that.
  const checkInParts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(walkIn.data.checkInAt)).map((p) => [p.type, p.value]));
  const visitEnd = Math.ceil((Number(checkInParts.hour) * 60 + Number(checkInParts.minute) + 90) / 15) * 15;
  const startMinutes = starts.map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  assert.ok(startMinutes.length > 0 && startMinutes.every((m) => m >= visitEnd), `slots ${starts.join(",")} must start at or after minute ${visitEnd}`);
  step(`online slots skip the walk-in's session (first open slot ${starts[0]})`);
  const direct = await op("create-booking", { name: "Capacity clash", phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, date: today, startTime: nextHour, partySize: 1, serviceId: service, units: 1 });
  assert.equal(direct.status, 409, JSON.stringify(direct));
  step("booking the occupied slot directly is refused (409)");

  // Re-confirming the cancelled booking is refused while the walk-in holds the unit.
  assert.equal((await op("update-booking-status", { bookingId: booking.data.id, status: "CONFIRMED" }, admin)).status, 409);
  step("re-confirming the cancelled booking is refused while the unit is in use");

  // After check-out the unit is free again.
  await op("check-out-guest", { visitId: walkIn.data.id }, admin);
  await op("mark-visit-paid", { visitId: walkIn.data.id }, admin);
  const after = await op("get-available-slots", { date: today, partySize: 1, serviceId: service, units: 1 });
  assert.ok(after.data.slots.some((s) => s.startTime === nextHour), "slot frees up after check-out");
  assert.equal((await op("update-booking-status", { bookingId: booking.data.id, status: "CONFIRMED" }, admin)).status, 200);
  step("after check-out the slot is bookable again and the old booking can be re-confirmed");
  await op("update-booking-status", { bookingId: booking.data.id, status: "CANCELLED" }, admin);

  // T-11: check-in only on the booking day, from checkInEarlyMinutes before the start; no-shows only after it.
  const phone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const later = await op("create-phone-booking", { name: "Window check", phone: phone(), date: today, startTime: nextHour, partySize: 1, serviceId: "default-pc", units: 1 }, admin);
  assert.equal(later.status, 200, JSON.stringify(later));
  assert.equal((await op("update-cafe-settings", { ...original, openingTime: "00:00", closingTime: "23:45", slotMinutes: 60, checkInEarlyMinutes: 0 }, admin)).status, 200);
  const tooEarly = await op("check-in-guest", { bookingId: later.data.id }, admin);
  assert.equal(tooEarly.status, 409, JSON.stringify(tooEarly));
  step(`check-in before the window is refused: "${tooEarly.message}"`);
  const notYet = await op("update-booking-status", { bookingId: later.data.id, status: "NO_SHOW" }, admin);
  assert.equal(notYet.status, 409);
  step("a booking can't be a no-show before its start");
  assert.equal((await op("update-cafe-settings", { ...original, openingTime: "00:00", closingTime: "23:45", slotMinutes: 60, checkInEarlyMinutes: 120 }, admin)).status, 200);
  const inWindow = await op("check-in-guest", { bookingId: later.data.id }, admin);
  assert.equal(inWindow.status, 200, JSON.stringify(inWindow));
  step("with a 120-minute early window the same booking checks in");
  await op("check-out-guest", { visitId: inWindow.data.id }, admin);
  await op("mark-visit-paid", { visitId: inWindow.data.id }, admin);
  const tomorrowKey = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(Date.now() + 864e5));
  const tomorrowBooking = await op("create-phone-booking", { name: "Tomorrow check", phone: phone(), date: tomorrowKey, startTime: "12:00", partySize: 1, serviceId: "default-pc", units: 1 }, admin);
  assert.equal(tomorrowBooking.status, 200, JSON.stringify(tomorrowBooking));
  const wrongDay = await op("check-in-guest", { bookingId: tomorrowBooking.data.id }, admin);
  assert.equal(wrongDay.status, 409);
  step(`a booking for tomorrow can't be checked in today (Q15): "${wrongDay.message}"`);
  await op("update-booking-status", { bookingId: tomorrowBooking.data.id, status: "CANCELLED" }, admin);

  // T-14 / Q13: the player limit applies across all services at once.
  assert.equal((await op("update-cafe-settings", { ...original, openingTime: "00:00", closingTime: "23:45", slotMinutes: 60, capacity: 4 }, admin)).status, 200);
  // Clear today's floor and next-hour bookings so the count starts from zero.
  const floor = (await op("get-admin-overview", null, admin)).data;
  for (const v of floor.activeVisits) { await op("check-out-guest", { visitId: v.id }, admin); await op("mark-visit-paid", { visitId: v.id }, admin); }
  const sameSlot = await op("list-bookings", { from: today, to: today, status: "CONFIRMED" }, admin);
  for (const b of sameSlot.data.bookings) await op("update-booking-status", { bookingId: b.id, status: "CANCELLED" }, admin);
  const group = await op("create-phone-booking", { name: "Venue group", phone: phone(), date: today, startTime: nextHour, partySize: 3, serviceId: "default-pc", units: 3 }, admin);
  assert.equal(group.status, 200, JSON.stringify(group));
  const venueSlots = await op("get-available-slots", { date: today, partySize: 2, serviceId: "default-ps5", units: 1 });
  assert.ok(!venueSlots.data.slots.some((slot) => slot.startTime === nextHour), "a 2-player slot on another service must be hidden when only 1 player place is left");
  assert.ok((await op("get-available-slots", { date: today, partySize: 1, serviceId: "default-ps5", units: 1 })).data.slots.some((slot) => slot.startTime === nextHour), "1 player still fits");
  const overflow = await op("create-booking", { name: "Venue overflow", phone: phone(), date: today, startTime: nextHour, partySize: 2, serviceId: "default-ps5", units: 1 });
  assert.equal(overflow.status, 409, JSON.stringify(overflow));
  step(`venue limit 4: a group of 3 on PC blocks a group of 2 on PS5 at ${nextHour}: "${overflow.message}"`);
  const walkInOverflow = await op("check-in-guest", { name: "Venue walk-in", partySize: 2, serviceId: "default-ps5", units: 1 }, admin);
  assert.equal(walkInOverflow.status, 409, JSON.stringify(walkInOverflow));
  step("a walk-in group that would exceed the venue limit during its session is refused");
  await op("update-booking-status", { bookingId: group.data.id, status: "CANCELLED" }, admin);
} finally {
  await restore();
}
console.log("ALL CAPACITY CHECKS PASSED");
