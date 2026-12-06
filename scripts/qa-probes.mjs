// QA regression probes for src/server/operations.ts using an in-memory entity layer.
// Run: node --experimental-strip-types scripts/qa-probes.mjs   (needs the Wasp SDK built, like test:api)
// "DEFECT" = known defect still present; "ok" = fixed / control passed. See reports/03-qa-report.md.
// Each probe returns true when the *defect* is present (i.e. bad input accepted / bug reproduced).
// The real Wasp SDK validates env vars on import; give it harmless local defaults (same as api-smoke.mjs).
for (const [key, value] of Object.entries({
  DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/test",
  SMTP_HOST: "localhost", SMTP_PORT: "25", SMTP_USERNAME: "test", SMTP_PASSWORD: "test",
  WASP_SERVER_URL: "http://localhost:3001", WASP_WEB_CLIENT_URL: "http://localhost:3000",
})) process.env[key] ??= value;
const repo = new URL("..", import.meta.url);
await import(new URL("scripts/ts-resolve.mjs", repo).href);
const rawOps = await import(new URL("src/server/operations.ts", repo).href);
// Give each operation only the entities main.wasp declares for it, as Wasp does at runtime, so a
// missing declaration shows up here instead of as a 500 in production.
const { readFileSync } = await import("node:fs");
const declared = Object.fromEntries(readFileSync(new URL("main.wasp", repo), "utf8").split(/^(?=query |action )/m).slice(1)
  .map((block) => [/^\w+\s+(\w+)/.exec(block)[1], (/entities:\s*\[([^\]]*)\]/.exec(block)?.[1] ?? "").split(",").map((e) => e.trim()).filter(Boolean)]));
if (Object.keys(declared).length < 10) throw new Error("could not parse operations from main.wasp");
const ops = Object.fromEntries(Object.entries(rawOps).map(([name, fn]) => [name, typeof fn !== "function" || !declared[name] ? fn
  : (args, ctx) => fn(args, { ...ctx, entities: Object.fromEntries(declared[name].map((e) => [e, ctx.entities[e]])) })]));

const dhakaKey = (offsetDays = 0) => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const d = new Date(`${p.find((x) => x.type === "year").value}-${p.find((x) => x.type === "month").value}-${p.find((x) => x.type === "day").value}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};
const tomorrow = dhakaKey(1);
// The next whole-hour slot today in cafe time ("HH:00"), or null late in the evening. A walk-in starting
// now (60-minute service) overlaps it unless "now" is exactly on the hour.
// The current whole hour in cafe time: a booking at this time has started, so it is inside the check-in window.
const currentHourToday = () => `${new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", hourCycle: "h23" }).format(new Date())}:00`;
const nextHourToday = () => { const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()); const h = Number(p.find((x) => x.type === "hour").value), m = Number(p.find((x) => x.type === "minute").value); return h >= 22 || m === 0 ? null : `${String(h + 1).padStart(2, "0")}:00`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeDb({ latency = 0 } = {}) {
  const db = {
    settings: { id: "default", brandName: "PLAYBOX", timeZone: "Asia/Dhaka", currency: "BDT", openingTime: "12:00", closingTime: "23:00", openDays: "0,1,2,3,4,5,6", slotMinutes: 60, capacity: 32, phone: "" },
    services: [{ id: "default-ps5", name: "PS5 station", billingUnit: "HOURLY", price: 250, durationMinutes: 60, capacity: 1, active: true }],
    bookings: [], visits: [], snacks: [], orders: [], writes: [], audit: [], closed: [],
  };
  const wait = () => (latency ? sleep(latency) : undefined);
  const matchDate = (value, cond) => !cond || (cond.gte ? value >= cond.gte : true);
  const entities = {
    CafeSettings: {
      findUnique: async () => db.settings,
      upsert: async ({ update }) => { Object.assign(db.settings, update); db.writes.push("settings"); return db.settings; },
    },
    CafeService: {
      findMany: async () => db.services,
      findUnique: async ({ where }) => db.services.find((s) => s.id === where.id) ?? null,
      upsert: async ({ create }) => { db.services.push(create); db.writes.push(`service-upsert:${create.id}`); return create; },
      create: async ({ data }) => { const s = { id: `svc-${db.services.length}`, ...data }; db.services.push(s); return s; },
    },
    Booking: {
      findMany: async ({ where }) => { await wait(); return db.bookings.filter((b) => (!where.id?.startsWith || b.id.startsWith(where.id.startsWith)) && (!where.userId || b.userId === where.userId) && (!where.phoneKey || b.phoneKey === where.phoneKey) && (where.status !== "CONFIRMED" || b.status === "CONFIRMED") && (!where.serviceId || b.serviceId === where.serviceId) && (!where.bookingDay || (where.bookingDay instanceof Date ? +b.bookingDay === +where.bookingDay : matchDate(b.bookingDay, where.bookingDay))) && b.status !== "CANCELLED"); },
      findUnique: async ({ where }) => { const b = db.bookings.find((x) => x.id === where.id); return b ? { ...b, visit: db.visits.find((v) => v.bookingId === b.id) ?? null } : null; },
      create: async ({ data }) => { await wait(); const b = { id: `bk-${db.bookings.length + 1}`, status: "CONFIRMED", ...data }; db.bookings.push(b); return b; },
      update: async ({ where, data }) => Object.assign(db.bookings.find((b) => b.id === where.id), data),
      count: async ({ where }) => db.bookings.filter((b) => b.phoneKey === where.phoneKey && (!where.source || b.source === where.source) && (!where.status || b.status === where.status) && (!where.bookingDay?.gte || b.bookingDay >= where.bookingDay.gte)).length,
      updateMany: async ({ where, data }) => { const hit = db.bookings.filter((b) => where.id.in.includes(b.id)); hit.forEach((b) => Object.assign(b, data)); return { count: hit.length }; },
    },
    Visit: {
      findMany: async ({ where }) => db.visits.filter((v) => (where.serviceId ? v.serviceId === where.serviceId : true) && (where.checkOutAt === null ? !v.checkOutAt : true) && (where.checkOutAt?.not === null ? !!v.checkOutAt : true) && (where.payment ? v.payment === where.payment : true) && matchDate(v.checkInAt, where.checkInAt)).map((v) => ({ ...v, snackOrders: db.orders.filter((o) => o.visitId === v.id) })),
      findUnique: async ({ where }) => { const v = db.visits.find((x) => x.id === where.id); return v ? { ...v, snackOrders: db.orders.filter((o) => o.visitId === v.id) } : null; },
      create: async ({ data }) => { const v = { id: `v-${db.visits.length + 1}`, checkInAt: new Date(), checkOutAt: null, payment: "UNPAID", ...data }; db.visits.push(v); return v; },
      update: async ({ where, data }) => Object.assign(db.visits.find((v) => v.id === where.id), data),
    },
    SnackItem: { findMany: async () => db.snacks, findUnique: async () => null, create: async ({ data }) => data },
    SnackOrder: {
      create: async ({ data }) => { const o = { id: `o-${db.orders.length + 1}`, ...data }; db.orders.push(o); return o; },
      findUnique: async ({ where }) => { const o = db.orders.find((x) => x.id === where.id); return o ? { ...o, visit: db.visits.find((v) => v.id === o.visitId) } : null; },
      delete: async ({ where }) => { const i = db.orders.findIndex((x) => x.id === where.id); return db.orders.splice(i, 1)[0]; },
    },
    AuditLog: { create: async ({ data }) => { db.audit.push(data); return data; } },
    ClosedDay: { findUnique: async ({ where }) => db.closed.find((c) => +c.date === +where.date) ?? null, findMany: async () => db.closed, upsert: async ({ create }) => { db.closed.push(create); return create; }, deleteMany: async ({ where }) => { const before = db.closed.length; db.closed = db.closed.filter((c) => +c.date !== +where.date); return { count: before - db.closed.length }; } },
  };
  makeDb.entitiesOf = (target) => (target === db ? entities : null);
  return { db, anon: { user: null, entities }, staff: { user: { id: "u-staff", email: "staff@qa.test", role: "STAFF" }, entities }, admin: { user: { id: "u-admin", email: "admin@qa.test", role: "ADMIN" }, entities } };
}

const base = { name: "QA Guest", phone: "+8801700000000", date: tomorrow, startTime: "12:00", partySize: 2, serviceId: "default-ps5", units: 1 };
const accepted = async (fn) => { try { await fn(); return true; } catch { return false; } };
const settingsArgs = { brandName: "PLAYBOX", heroTitleLine1: "a", heroTitleLine2: "b", heroBody: "c", heroImageUrl: "https://example.com/x.jpg", openingTime: "12:00", closingTime: "23:00", openDays: "0,1,2,3,4,5,6", slotMinutes: 60, capacity: 32, timeZone: "Asia/Dhaka", currency: "BDT", phone: "" };

const probes = {
  "Q01 startTime '12:60' accepted (invalid minute)": async () => { const { anon, db } = makeDb(); const ok = await accepted(() => ops.createBooking({ ...base, startTime: "12:60" }, anon)); return ok && db.bookings[0]?.startTime === "12:60"; },
  "Q02 booking for a past date accepted": async () => { const { anon } = makeDb(); return accepted(() => ops.createBooking({ ...base, date: dhakaKey(-30) }, anon)); },
  "Q03 booking 900+ years ahead accepted": async () => { const { anon } = makeDb(); return accepted(() => ops.createBooking({ ...base, date: "2999-01-01" }, anon)); },
  "Q04 10,000-char name / notes accepted": async () => { const { anon } = makeDb(); return accepted(() => ops.createBooking({ ...base, name: "x".repeat(10000), notes: "y".repeat(10000) }, anon)); },
  "Q05 non-numeric phone 'abcdef' accepted": async () => { const { anon } = makeDb(); return accepted(() => ops.createBooking({ ...base, phone: "abcdef" }, anon)); },
  "Q06 slot query with units=1.5 accepted silently": async () => { const { anon } = makeDb(); return accepted(() => ops.getAvailableSlots({ date: tomorrow, partySize: 1, serviceId: "default-ps5", units: 1.5 }, anon)); },
  "Q07 currency 'ZZZZ' saved (crashes Intl.NumberFormat on every page)": async () => { const { admin } = makeDb(); const ok = await accepted(() => ops.updateCafeSettings({ ...settingsArgs, currency: "ZZZZ" }, admin)); let crashes = false; try { new Intl.NumberFormat("en-BD", { style: "currency", currency: "ZZZZ" }); } catch { crashes = true; } return ok && crashes; },
  "Q08 opening time '09:75' accepted": async () => { const { admin } = makeDb(); return accepted(() => ops.updateCafeSettings({ ...settingsArgs, openingTime: "09:75" }, admin)); },
  "Q09 5,000-char settings phone accepted": async () => { const { admin } = makeDb(); return accepted(() => ops.updateCafeSettings({ ...settingsArgs, phone: "1".repeat(5000) }, admin)); },
  "Q10 concurrent bookings overbook a 1-unit service": async () => { const { anon, db } = makeDb({ latency: 20 }); await Promise.allSettled([ops.createBooking(base, anon), ops.createBooking({ ...base, name: "Other" }, anon)]); return db.bookings.length > 1; },
  // 90-minute sessions: a walk-in starting this quarter-hour always overlaps the next whole-hour booking.
  "Q11 walk-in seated on a unit booked for the next slot": async () => { const { anon, staff, db } = makeDb(); Object.assign(db.settings, { openingTime: "00:00", closingTime: "23:45" }); db.services[0].durationMinutes = 90; const next = nextHourToday(); if (!next) return false; await ops.createBooking({ ...base, date: dhakaKey(0), startTime: next }, anon); return accepted(() => ops.checkInGuest({ name: "Walk in", partySize: 1, serviceId: "default-ps5", units: 1 }, staff)); },
  "Q12 online slots ignore guests already on the floor": async () => { const { anon, staff, db } = makeDb(); Object.assign(db.settings, { openingTime: "00:00", closingTime: "23:45" }); const next = nextHourToday(); if (!next) return false; await ops.checkInGuest({ name: "Walk in", partySize: 1, serviceId: "default-ps5", units: 1 }, staff); const r = await ops.getAvailableSlots({ date: dhakaKey(0), partySize: 1, serviceId: "default-ps5", units: 1 }, anon); return r.slots.some((slot) => slot.startTime === next); },
  "Q13 'player capacity' only limits one group (2x32 players same slot ok)": async () => { const { anon, db } = makeDb(); db.services[0].capacity = 4; await ops.createBooking({ ...base, partySize: 32 }, anon); return accepted(() => ops.createBooking({ ...base, partySize: 32, name: "Second" }, anon)); },
  "Q14 billing policy can't give a grace period (61-minute session with 5-minute grace still billed 2 h)": async () => { const { staff, db } = makeDb(); Object.assign(db.settings, { billingGraceMinutes: 5, billingIncrementMinutes: 60 }); db.visits.push({ id: "v1", serviceRate: 100, billingUnit: "HOURLY", units: 1, checkInAt: new Date(Date.now() - 61 * 60000), checkOutAt: null }); const r = await ops.checkOutGuest({ visitId: "v1" }, staff); return r.billedMinutes !== 60 || r.serviceSubtotal !== 100; },
  "Q27 default billing changed (must stay: every started hour billed, 61 min = 2 h; 30-min increments bill 90 min)": async () => { const a = makeDb(); a.db.visits.push({ id: "v1", serviceRate: 100, billingUnit: "HOURLY", units: 1, checkInAt: new Date(Date.now() - 61 * 60000), checkOutAt: null }); const r1 = await ops.checkOutGuest({ visitId: "v1" }, a.staff); const b = makeDb(); Object.assign(b.db.settings, { billingIncrementMinutes: 30 }); b.db.visits.push({ id: "v2", serviceRate: 100, billingUnit: "HOURLY", units: 2, checkInAt: new Date(Date.now() - 61 * 60000), checkOutAt: null }); const r2 = await ops.checkOutGuest({ visitId: "v2" }, b.staff); return !(r1.billedHours === 2 && r1.serviceSubtotal === 200 && r2.billedMinutes === 90 && r2.serviceSubtotal === 300); },
  "Q15 booking for another day can be checked in today": async () => { const { anon, staff } = makeDb(); const b = await ops.createBooking({ ...base, date: dhakaKey(5) }, anon); return accepted(() => ops.checkInGuest({ bookingId: b.id }, staff)); },
  "Q16 paying an already-paid visit overwrites paidAt": async () => { const { staff, db } = makeDb(); db.visits.push({ id: "v1", checkOutAt: new Date(), billTotal: 100, payment: "PAID", paidAt: new Date(0) }); await ops.markVisitPaid({ visitId: "v1" }, staff).catch(() => {}); return +db.visits[0].paidAt !== 0; },
  "Q17 anonymous slot query writes to DB (upserts default service)": async () => { const { anon, db } = makeDb(); db.services = []; await ops.getAvailableSlots({ date: tomorrow, partySize: 1, serviceId: "default-pool", units: 1 }, anon).catch(() => {}); return db.writes.some((w) => w.startsWith("service-upsert")); },
  "Q18 unpaid bill older than 7 days hidden from staff console": async () => { const { staff, db } = makeDb(); db.visits.push({ id: "old", serviceName: "PS5", checkInAt: new Date(Date.now() - 9 * 864e5), checkOutAt: new Date(Date.now() - 9 * 864e5), billTotal: 500, payment: "UNPAID" }); const r = await ops.getAdminOverview(undefined, staff); return !(r.unpaidVisits ?? r.visits).some((v) => v.id === "old"); },
  "Q19 customer role blocked from staff console (control)": async () => { const { db, ...c } = makeDb(); return accepted(() => ops.getAdminOverview(undefined, { ...c.anon, user: { role: "CUSTOMER" } })); },
  "Q20 staff blocked from admin settings (control)": async () => { const { staff } = makeDb(); return accepted(() => ops.updateCafeSettings(settingsArgs, staff)); },
  "Q22 checking out a booked guest fails (Booking entity not declared)": async () => { const { anon, staff, db } = makeDb(); db.bookings.push({ id: "bk-t", serviceId: "default-ps5", serviceName: "PS5", serviceRate: 250, billingUnit: "HOURLY", units: 1, name: "Booked guest", phone: "01700000000", partySize: 1, bookingDay: new Date(`${dhakaKey(0)}T00:00:00Z`), startTime: currentHourToday(), durationMinutes: 60, status: "CONFIRMED" }); const v = await ops.checkInGuest({ bookingId: "bk-t" }, staff); const ok = await accepted(() => ops.checkOutGuest({ visitId: v.id }, staff)); return !ok || db.bookings[0].status !== "COMPLETED"; },
  "Q23 staff and admin actions leave no audit trail": async () => { const { anon, staff, admin, db } = makeDb(); const b = await ops.createPhoneBooking(base, staff); await ops.updateBookingStatus({ bookingId: b.id, status: "CANCELLED" }, staff); const v = await ops.checkInGuest({ name: "Audit walk-in", partySize: 1, serviceId: "default-ps5", units: 1 }, staff); await ops.checkOutGuest({ visitId: v.id }, staff); await ops.markVisitPaid({ visitId: v.id }, staff); await ops.updateCafeSettings({ ...settingsArgs, capacity: 40 }, admin); const actions = db.audit.map((e) => e.action); const expected = ["booking.create.phone", "booking.cancel", "visit.checkin.walkin", "visit.checkout", "visit.paid", "settings.update"]; return !expected.every((a) => actions.includes(a)) || db.audit.some((e) => e.action !== "booking.create.online" && !e.actorEmail); },
  "Q24 one phone number can hold unlimited upcoming online bookings": async () => { const { anon } = makeDb(); const r = []; for (const [i, t] of ["12:00", "13:00", "14:00", "15:00"].entries()) r.push(await accepted(() => ops.createBooking({ ...base, startTime: t, name: `Spam ${i}`, phone: i % 2 ? "+880 1711-000000" : "01711000000" }, anon))); return r[3]; },
  "Q25 staff cannot bulk-cancel one number's upcoming bookings": async () => { const { anon, staff, db } = makeDb(); await ops.createBooking({ ...base, startTime: "12:00", phone: "01722000000" }, anon); await ops.createBooking({ ...base, startTime: "13:00", phone: "+8801722000000" }, anon); await ops.createBooking({ ...base, startTime: "14:00", phone: "01733000000", name: "Other" }, anon); const r = await ops.cancelBookingsByPhone({ phone: "01722 000000" }, staff).catch(() => ({ cancelled: 0 })); return r.cancelled !== 2 || db.bookings.find((b) => b.phone === "01733000000").status !== "CONFIRMED"; },
  "Q26 no-show: a past-start booking can't be marked, or a future one can": async () => { const { staff, db } = makeDb(); db.bookings.push({ id: "past", serviceId: "default-ps5", serviceName: "PS5", units: 1, name: "Late", phone: "01700000000", partySize: 1, bookingDay: new Date(`${dhakaKey(-1)}T00:00:00Z`), startTime: "18:00", durationMinutes: 60, status: "CONFIRMED" }, { id: "future", serviceId: "default-ps5", serviceName: "PS5", units: 1, name: "Soon", phone: "01700000001", partySize: 1, bookingDay: new Date(`${dhakaKey(2)}T00:00:00Z`), startTime: "18:00", durationMinutes: 60, status: "CONFIRMED" }); const past = await accepted(() => ops.updateBookingStatus({ bookingId: "past", status: "NO_SHOW" }, staff)); const future = await accepted(() => ops.updateBookingStatus({ bookingId: "future", status: "NO_SHOW" }, staff)); return !past || future || db.bookings[0].status !== "NO_SHOW"; },
  "Q28 wrong-typed public input is coerced (object name, string party size)": async () => { const { anon, db } = makeDb(); const a = await accepted(() => ops.createBooking({ ...base, name: { toString: () => "Sneaky name" } }, anon)); const b = await accepted(() => ops.createBooking({ ...base, startTime: "13:00", partySize: "2" }, anon)); const c = await accepted(() => ops.getAvailableSlots({ date: tomorrow, partySize: [2], serviceId: "default-ps5" }, anon)); return a || b || c || db.bookings.length > 0; },
  "Q29 snack lines can't be voided on an open tab, or can be after check-out": async () => { const { staff, db } = makeDb(); db.snacks.push({ id: "cola", name: "Cola", price: 80, available: true }); const entities = staff.entities; entities.SnackItem.findUnique = async ({ where }) => db.snacks.find((x) => x.id === where.id) ?? null; db.visits.push({ id: "v1", name: "Tab", serviceRate: 100, billingUnit: "HOURLY", units: 1, checkInAt: new Date(), checkOutAt: null }); const o = await ops.addSnackCharge({ visitId: "v1", snackItemId: "cola", quantity: 1 }, staff); const voided = await accepted(() => ops.removeSnackCharge({ orderId: o.id }, staff)); const o2 = await ops.addSnackCharge({ visitId: "v1", snackItemId: "cola", quantity: 1 }, staff); db.visits[0].checkOutAt = new Date(); const afterClose = await accepted(() => ops.removeSnackCharge({ orderId: o2.id }, staff)); return !voided || afterClose || db.orders.length !== 1; },
  "Q30 discount rules not enforced (staff cap 25%, reason required, no change after payment, admin unlimited)": async () => { const mk = () => { const d = makeDb(); d.db.visits.push({ id: "b1", name: "Bill", checkOutAt: new Date(), serviceSubtotal: 400, snackSubtotal: 100, billTotal: 500, payment: "UNPAID" }); return d; }; const a = mk(); const staffOver = await accepted(() => ops.applyDiscount({ visitId: "b1", amount: 200, reason: "friend" }, a.staff)); const noReason = await accepted(() => ops.applyDiscount({ visitId: "b1", amount: 50, reason: "" }, a.staff)); const staffOk = await accepted(() => ops.applyDiscount({ visitId: "b1", amount: 100, reason: "regular" }, a.staff)); const total = a.db.visits[0].billTotal; const b = mk(); const adminBig = await accepted(() => ops.applyDiscount({ visitId: "b1", amount: 400, reason: "event comp" }, b.admin)); b.db.visits[0].payment = "PAID"; const afterPaid = await accepted(() => ops.applyDiscount({ visitId: "b1", amount: 10, reason: "late" }, b.admin)); return staffOver || noReason || !staffOk || total !== 400 || !adminBig || afterPaid; },
  "Q31 payment method not recorded or invalid method accepted": async () => { const { staff, db } = makeDb(); db.visits.push({ id: "p1", name: "Pay", checkOutAt: new Date(), billTotal: 300, payment: "UNPAID" }, { id: "p2", name: "Pay2", checkOutAt: new Date(), billTotal: 300, payment: "UNPAID" }); await ops.markVisitPaid({ visitId: "p1", method: "BKASH" }, staff); const bad = await accepted(() => ops.markVisitPaid({ visitId: "p2", method: "BITCOIN" }, staff)); return db.visits[0].paymentMethod !== "BKASH" || bad; },
  "Q32 customers can't see/cancel their own bookings, or can cancel someone else's": async () => { const { db } = makeDb(); const alice = { user: { id: "u-alice", role: "CUSTOMER" }, entities: makeDb.entitiesOf(db) }; const bob = { user: { id: "u-bob", role: "CUSTOMER" }, entities: makeDb.entitiesOf(db) }; const b = await ops.createBooking({ ...base, startTime: "18:00" }, alice); const mine = await ops.getMyBookings(undefined, alice); const bobCancel = await accepted(() => ops.cancelMyBooking({ bookingId: b.id }, bob)); const aliceCancel = await accepted(() => ops.cancelMyBooking({ bookingId: b.id }, alice)); return b.userId !== "u-alice" || mine.bookings.length !== 1 || !mine.bookings[0].canCancel || bobCancel || !aliceCancel || db.bookings[0].status !== "CANCELLED"; },
  "Q33 guest lookup/cancel by reference works without the right phone, or doesn't work with it": async () => { const { anon, db } = makeDb(); db.bookings.push({ id: "abcdef12-3456-7890-abcd-ef1234567890", serviceId: "default-ps5", serviceName: "PS5", units: 1, name: "Guest", phone: "01712345678", phoneKey: "1712345678", partySize: 2, bookingDay: new Date(`${dhakaKey(3)}T00:00:00Z`), startTime: "18:00", durationMinutes: 60, status: "CONFIRMED" }); const wrongPhone = await accepted(() => ops.lookupBooking({ reference: "ABCDEF12", phone: "01799999999" }, anon)); const badRef = await accepted(() => ops.lookupBooking({ reference: "zzzz", phone: "01712345678" }, anon)); const found = await ops.lookupBooking({ reference: "Ref ABCDEF12", phone: "+880 1712-345678" }, anon); const cancelled = await accepted(() => ops.cancelBookingByReference({ reference: "abcdef12", phone: "01712345678" }, anon)); return wrongPhone || badRef || !found.canCancel || !cancelled || db.bookings[0].status !== "CANCELLED"; },
  "Q34 report/cash-up totals wrong or open to staff": async () => { const { staff, admin, db } = makeDb(); const now = new Date(); db.visits.push({ id: "r1", name: "A", serviceName: "PS5", checkOutAt: now, serviceSubtotal: 250, snackSubtotal: 50, billTotal: 300, payment: "PAID", paymentMethod: "CASH" }, { id: "r2", name: "B", serviceName: "Pool", checkOutAt: now, serviceSubtotal: 220, snackSubtotal: 0, discountAmount: 20, billTotal: 200, payment: "PAID", paymentMethod: "BKASH" }, { id: "r3", name: "C", serviceName: "PS5", checkOutAt: now, serviceSubtotal: 100, snackSubtotal: 0, billTotal: 100, payment: "UNPAID" }, { id: "r4", name: "Old", serviceName: "PS5", checkOutAt: new Date(Date.now() - 5 * 864e5), serviceSubtotal: 999, snackSubtotal: 0, billTotal: 999, payment: "PAID", paymentMethod: "CASH" }); const blocked = await accepted(() => ops.getReport({}, staff)); const r = await ops.getReport({}, admin); const m = Object.fromEntries(r.byMethod.map((x) => [x.method, x.total])); return blocked || r.totals.net !== 600 || r.totals.collected !== 500 || r.totals.discounts !== 20 || r.totals.unpaid !== 100 || r.totals.gross !== 620 || m.CASH !== 300 || m.BKASH !== 200 || r.visits.length !== 3 || r.byService[0].name !== "PS5"; },
  "Q35 closed dates or multi-session bookings not enforced": async () => { const { anon, admin, db } = makeDb(); db.services[0].capacity = 2; const day = dhakaKey(4); await ops.addClosedDay({ date: day, note: "Eid" }, admin); const closedSlots = await ops.getAvailableSlots({ date: day, partySize: 1, serviceId: "default-ps5", units: 1 }, anon); const closedBooking = await accepted(() => ops.createBooking({ ...base, date: day }, anon)); await ops.removeClosedDay({ date: day }, admin); const reopened = await accepted(() => ops.createBooking({ ...base, date: day, startTime: "20:00" }, anon)); const two = await ops.createBooking({ ...base, date: tomorrow, startTime: "12:00", sessions: 2, name: "Two sessions" }, anon); const tooMany = await accepted(() => ops.createBooking({ ...base, date: tomorrow, startTime: "14:00", sessions: 4, name: "Four" }, anon)); const lateLong = await accepted(() => ops.createBooking({ ...base, date: tomorrow, startTime: "22:00", sessions: 2, name: "Past closing" }, anon)); return closedSlots.slots.length !== 0 || !closedSlots.closed || closedBooking || !reopened || two.durationMinutes !== 120 || tooMany || lateLong; },
  "Q21 re-confirming a cancelled booking overbooks a full slot": async () => { const { anon, staff } = makeDb(); const first = await ops.createBooking(base, anon); await ops.updateBookingStatus({ bookingId: first.id, status: "CANCELLED" }, staff); await ops.createBooking({ ...base, name: "Second" }, anon); const overbooked = await accepted(() => ops.updateBookingStatus({ bookingId: first.id, status: "CONFIRMED" }, staff)); const control = makeDb(); const lone = await ops.createBooking(base, control.anon); await ops.updateBookingStatus({ bookingId: lone.id, status: "CANCELLED" }, control.staff); const reconfirmWorks = await accepted(() => ops.updateBookingStatus({ bookingId: lone.id, status: "CONFIRMED" }, control.staff)); return overbooked || !reconfirmWorks; },
};

const results = [];
for (const [name, probe] of Object.entries(probes)) {
  let defect;
  try { defect = await probe(); } catch (error) { defect = `probe error: ${error.message}`; }
  results.push({ probe: name, defect });
  console.log(`${defect === true ? "DEFECT " : defect === false ? "ok     " : "ERROR  "} ${name}${typeof defect === "string" ? ` (${defect})` : ""}`);
}
// Exit non-zero when any probe finds a defect or errors, so CI can gate on it (T-16).
const failing = results.filter((result) => result.defect !== false);
if (failing.length) {
  console.error(`\n${failing.length} probe(s) failed.`);
  process.exitCode = 1;
}
