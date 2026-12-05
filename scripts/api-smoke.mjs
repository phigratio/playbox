import assert from "node:assert/strict";

Object.assign(process.env, {
  DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://test:test@127.0.0.1:5432/test",
  SMTP_HOST: process.env.SMTP_HOST ?? "localhost",
  SMTP_PORT: process.env.SMTP_PORT ?? "25",
  SMTP_USERNAME: process.env.SMTP_USERNAME ?? "test",
  SMTP_PASSWORD: process.env.SMTP_PASSWORD ?? "test",
  WASP_SERVER_URL: process.env.WASP_SERVER_URL ?? "http://localhost:3001",
  WASP_WEB_CLIENT_URL: process.env.WASP_WEB_CLIENT_URL ?? "http://localhost:3000",
  ADMIN_EMAILS: process.env.ADMIN_EMAILS ?? "admin@example.com",
  STAFF_EMAILS: process.env.STAFF_EMAILS ?? "staff@example.com",
});

await import("./ts-resolve.mjs");
const operations = await import("../src/server/operations.ts");
const { getEmailUserFields } = await import("../src/server/userSignupFields.ts");
assert.equal(await getEmailUserFields.role({ email: "admin@example.com" }), "ADMIN");
assert.equal(await getEmailUserFields.role({ email: "staff@example.com" }), "STAFF");
assert.equal(await getEmailUserFields.role({ email: "guest@example.com" }), "CUSTOMER");
const todayParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
const tomorrow = new Date(`${todayParts.find((part) => part.type === "year").value}-${todayParts.find((part) => part.type === "month").value}-${todayParts.find((part) => part.type === "day").value}T00:00:00.000Z`);
tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
const date = tomorrow.toISOString().slice(0, 10);
const settings = {
  id: "default",
  brandName: "PLAYBOX",
  heroEyebrow: "Your next match starts here",
  heroTitleLine1: "Play hard.",
  heroTitleLine2: "Stay awhile.",
  heroBody: "Good games, good people.",
  heroImageUrl: "https://example.com/hero.jpg",
  tagline: "Good games, better company.",
  address: "Playbox Gaming Cafe",
  phone: "",
  timeZone: "Asia/Dhaka",
  currency: "BDT",
  openingTime: "12:00",
  closingTime: "15:00",
  openDays: "0,1,2,3,4,5,6",
  slotMinutes: 60,
  capacity: 2,
};
const bookings = [];
const services = [{ id: "default-ps5", name: "PS5 station", billingUnit: "HOURLY", price: 250, durationMinutes: 60, capacity: 2, active: true }];
const context = {
  user: null,
  entities: {
    CafeSettings: { findUnique: async () => settings },
    SnackItem: { findMany: async () => [] },
    CafeService: {
      findMany: async () => services,
      findUnique: async ({ where }) => services.find((service) => service.id === where.id) ?? null,
      upsert: async ({ create }) => { services.push(create); return create; },
      create: async ({ data }) => { services.push({ id: `service-${services.length + 1}`, ...data }); return services.at(-1); },
    },
    Booking: {
      findMany: async ({ where }) => bookings.filter((booking) => (!where.startTime || booking.startTime === where.startTime) && (!where.serviceId || booking.serviceId === where.serviceId) && booking.status !== "CANCELLED"),
      count: async ({ where }) => bookings.filter((booking) => booking.phoneKey === where.phoneKey && booking.source === where.source && booking.status !== "CANCELLED").length,
      create: async ({ data }) => {
        const booking = { id: `booking-${bookings.length + 1}`, status: "CONFIRMED", ...data };
        bookings.push(booking);
        return booking;
      },
    },
  },
};

const publicData = await operations.getPublicCafeData(undefined, context);
assert.equal(publicData.settings.brandName, "PLAYBOX");
assert.equal(publicData.snacks.length, 3);

const slotData = await operations.getAvailableSlots({ date, partySize: 1, serviceId: "default-ps5", units: 1 }, context);
assert.deepEqual(slotData.slots.map((slot) => slot.startTime), ["12:00", "13:00", "14:00"]);

const onlineBooking = await operations.createBooking({ name: "Test Guest", phone: "+880170000001", date, startTime: "12:00", partySize: 2, serviceId: "default-ps5", units: 2 }, context);
assert.equal(onlineBooking.source, "ONLINE");
assert.equal(onlineBooking.serviceName, "PS5 station");
const afterBooking = await operations.getAvailableSlots({ date, partySize: 1, serviceId: "default-ps5", units: 1 }, context);
assert.ok(!afterBooking.slots.some((slot) => slot.startTime === "12:00"));
await assert.rejects(
  operations.createBooking({ name: "Second Guest", phone: "+880170000002", date, startTime: "12:00", partySize: 1, serviceId: "default-ps5", units: 1 }, context),
  /fully booked/,
);

await assert.rejects(operations.getAdminOverview(undefined, context), /Staff access is required/);

const phoneBooking = await operations.createPhoneBooking({ name: "Phone Guest", phone: "+880170000003", date, startTime: "13:00", partySize: 1, serviceId: "default-ps5", units: 1 }, {
  ...context,
  user: { role: "STAFF" },
});
assert.equal(phoneBooking.source, "PHONE");

const walkInContext = {
  user: { role: "ADMIN" },
  entities: {
    CafeSettings: { findUnique: async () => settings },
    Booking: { findMany: async () => [] },
    CafeService: { findUnique: async () => services[0] },
    Visit: {
      findMany: async () => [],
      create: async ({ data }) => data,
    },
  },
};
const walkIn = await operations.checkInGuest({ name: "Walk-in group", phone: "+880170000004", partySize: 2, serviceId: "default-ps5", units: 1 }, walkInContext);
assert.equal(walkIn.serviceName, "PS5 station");
await assert.rejects(
  operations.checkInGuest({ name: "Full floor", phone: "+880170000005", partySize: 2, serviceId: "default-ps5", units: 1 }, {
    ...walkInContext,
    entities: { ...walkInContext.entities, Visit: { ...walkInContext.entities.Visit, findMany: async () => [{ serviceId: "default-ps5", units: 2, partySize: 1, checkInAt: new Date() }] } },
  }),
  /at capacity right now/,
);

const createdService = await operations.saveCafeService({ name: "VR room", category: "VR", description: "Immersive private room", billingUnit: "FIXED_SESSION", price: 600, durationMinutes: 90, capacity: 1 }, {
  user: { role: "ADMIN" },
  entities: { CafeService: { create: async ({ data }) => data } },
});
assert.equal(createdService.billingUnit, "FIXED_SESSION");
await assert.rejects(
  operations.saveCafeService({ name: "Restricted", price: 100, durationMinutes: 60, capacity: 1 }, { user: { role: "STAFF" }, entities: {} }),
  /Admin access is required/,
);

const report = await operations.getAdminOverview(undefined, {
  user: { role: "ADMIN" },
  entities: {
    CafeSettings: { findUnique: async () => settings },
    Booking: { findMany: async () => [] },
    Visit: { findMany: async () => [{
      id: "visit-report",
      serviceName: "PS5 station",
      serviceSubtotal: 500,
      billTotal: 660,
      checkInAt: new Date(),
      checkOutAt: new Date(),
      snackOrders: [],
    }] },
    SnackItem: { findMany: async () => [] },
    CafeService: { findMany: async () => services },
  },
});
assert.equal(report.analytics.serviceSales[0].sales, 500);
assert.equal(report.analytics.serviceByHour[0].visits, 1);

let savedBill;
const checkOutContext = {
  user: { role: "ADMIN" },
  entities: {
    CafeSettings: { findUnique: async () => settings },
    Visit: {
      findUnique: async () => ({
        id: "visit-1",
        bookingId: null,
        partySize: 2,
        serviceRate: 250,
        billingUnit: "HOURLY",
        units: 2,
        checkInAt: new Date(Date.now() - 90 * 60 * 1000),
        checkOutAt: null,
        snackOrders: [{ quantity: 2, unitPrice: 80 }],
      }),
      update: async ({ data }) => { savedBill = data; return data; },
    },
  },
};
const bill = await operations.checkOutGuest({ visitId: "visit-1" }, checkOutContext);
assert.equal(bill.billedHours, 2);
assert.equal(bill.billTotal, 1160);
assert.equal(savedBill.serviceSubtotal, 1000);
assert.equal(savedBill.snackSubtotal, 160);

console.log("API smoke checks passed: public data, service slots/capacity, online and phone booking, admin authorization, and service-plus-snack billing.");

// Rate-limit client identification (T-06): X-Real-IP is trusted only from loopback/private peers.
const { clientIp, takeToken } = await import("../src/server/middleware.ts");
const fakeReq = (remoteAddress, realIp) => ({ socket: { remoteAddress }, headers: realIp ? { "x-real-ip": realIp } : {} });
assert.equal(clientIp(fakeReq("8.8.8.8", "1.2.3.4")), "8.8.8.8", "public peer cannot spoof X-Real-IP");
assert.equal(clientIp(fakeReq("::ffff:8.8.4.4", "1.2.3.4")), "8.8.4.4");
assert.equal(clientIp(fakeReq("127.0.0.1", "1.2.3.4")), "1.2.3.4");
assert.equal(clientIp(fakeReq("::ffff:172.18.0.1", "5.6.7.8")), "5.6.7.8", "docker bridge peer is trusted");
assert.equal(clientIp(fakeReq("172.32.0.1", "5.6.7.8")), "172.32.0.1", "172.32/16 is public");
assert.equal(clientIp(fakeReq("10.0.0.5")), "10.0.0.5");
const rule = { capacity: 2, perMs: 60_000 };
assert.equal(takeToken("smoke", rule, 0), 0);
assert.equal(takeToken("smoke", rule, 0), 0);
assert.ok(takeToken("smoke", rule, 0) > 0, "third request in the same instant is limited");
assert.equal(takeToken("smoke", rule, 30_000), 0, "a token refills after perMs / capacity");
console.log("Rate-limit helpers: client IP trust rules and token bucket behave as expected.");
