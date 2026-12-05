import { PrismaClient } from "@prisma/client";
import { createProviderId, createUser, sanitizeAndSerializeProviderData } from "wasp/server/auth";

const services = [
  { id: "default-pool", name: "Pool table", category: "Pool", description: "A private table for your group.", billingUnit: "HOURLY" as const, price: 350, durationMinutes: 60, capacity: 2, active: true },
  { id: "default-ps5", name: "PS5 station", category: "Console", description: "Console time for your squad.", billingUnit: "HOURLY" as const, price: 250, durationMinutes: 60, capacity: 4, active: true },
  { id: "default-pc", name: "PC gaming", category: "PC", description: "High-performance PC seats.", billingUnit: "HOURLY" as const, price: 180, durationMinutes: 60, capacity: 12, active: true },
  { id: "seed-vr", name: "VR room", category: "VR", description: "A private immersive session.", billingUnit: "FIXED_SESSION" as const, price: 600, durationMinutes: 90, capacity: 1, active: true },
];

const snacks = [
  { id: "default-cola", name: "Cola", category: "Drinks", price: 80, available: true },
  { id: "default-fries", name: "Loaded fries", category: "Snacks", price: 150, available: true },
  { id: "default-nachos", name: "Nachos", category: "Snacks", price: 180, available: true },
];

function cafeDay(offsetDays: number) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const day = Number(parts.find((part) => part.type === "day")?.value);
  const result = new Date(Date.UTC(year, month - 1, day));
  result.setUTCDate(result.getUTCDate() + offsetDays);
  return result;
}

async function seedDemoUsers(client: PrismaClient) {
  if (process.env.PLAYBOX_SEED_USERS !== "true") return;

  const users = [
    { email: process.env.PLAYBOX_SEED_ADMIN_EMAIL, password: process.env.PLAYBOX_SEED_ADMIN_PASSWORD, role: "ADMIN" as const },
    { email: process.env.PLAYBOX_SEED_STAFF_EMAIL, password: process.env.PLAYBOX_SEED_STAFF_PASSWORD, role: "STAFF" as const },
    { email: process.env.PLAYBOX_SEED_CUSTOMER_EMAIL, password: process.env.PLAYBOX_SEED_CUSTOMER_PASSWORD, role: "CUSTOMER" as const },
  ];

  for (const seedUser of users) {
    const email = String(seedUser.email ?? "").trim().toLowerCase();
    const password = String(seedUser.password ?? "");
    if (!email || password.length < 16) throw new Error(`Set a valid email and 16+ character password for the seeded ${seedUser.role} account.`);

    const existing = await client.user.findUnique({ where: { email } });
    if (existing) {
      if (existing.role !== seedUser.role) await client.user.update({ where: { id: existing.id }, data: { role: seedUser.role } });
      continue;
    }

    const providerData = await sanitizeAndSerializeProviderData<"email">({
      hashedPassword: password,
      isEmailVerified: true,
      emailVerificationSentAt: null,
      passwordResetSentAt: null,
    });
    await createUser(createProviderId("email", email), providerData, { email, role: seedUser.role });
  }
}

export const seedPlaybox = async (client: PrismaClient) => {
  await client.cafeSettings.upsert({
    where: { id: "default" },
    create: {
      id: "default",
      brandName: "PLAYBOX",
      heroEyebrow: "Your next match starts here",
      heroTitleLine1: "Play hard.",
      heroTitleLine2: "Stay awhile.",
      heroBody: "Good games, good people, and snacks that arrive before the next round.",
      heroImageUrl: "https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&w=1200&q=85",
      tagline: "Good games, better company.",
      address: "Playbox Gaming Cafe",
      timeZone: "Asia/Dhaka",
      currency: "BDT",
      openingTime: "12:00",
      closingTime: "23:00",
      openDays: "0,1,2,3,4,5,6",
      slotMinutes: 60,
      capacity: 32,
      phone: "",
    },
    update: {},
  });

  for (const service of services) {
    await client.cafeService.upsert({ where: { id: service.id }, create: service, update: {} });
  }
  for (const snack of snacks) {
    await client.snackItem.upsert({ where: { id: snack.id }, create: snack, update: {} });
  }

  const firstDay = cafeDay(1);
  const secondDay = cafeDay(2);
  await client.booking.upsert({
    where: { id: "seed-booking-ps5" },
    create: {
      id: "seed-booking-ps5",
      serviceId: "default-ps5",
      serviceName: "PS5 station",
      serviceRate: 250,
      billingUnit: "HOURLY",
      durationMinutes: 60,
      units: 1,
      name: "Demo guest one",
      phone: "0000000001",
      bookingDay: firstDay,
      startTime: "18:00",
      partySize: 2,
      source: "ONLINE",
      status: "CONFIRMED",
      notes: "Demo booking",
    },
    update: {},
  });
  await client.booking.upsert({
    where: { id: "seed-booking-pool" },
    create: {
      id: "seed-booking-pool",
      serviceId: "default-pool",
      serviceName: "Pool table",
      serviceRate: 350,
      billingUnit: "HOURLY",
      durationMinutes: 60,
      units: 1,
      name: "Demo guest two",
      phone: "0000000002",
      bookingDay: secondDay,
      startTime: "20:00",
      partySize: 3,
      source: "PHONE",
      status: "CONFIRMED",
      notes: "Demo phone booking",
    },
    update: {},
  });

  const firstCheckIn = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  const firstCheckOut = new Date(firstCheckIn.getTime() + 2 * 60 * 60 * 1000);
  const secondCheckIn = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const secondCheckOut = new Date(secondCheckIn.getTime() + 60 * 60 * 1000);
  await client.visit.upsert({
    where: { id: "seed-visit-ps5" },
    create: {
      id: "seed-visit-ps5",
      serviceId: "default-ps5",
      serviceName: "PS5 station",
      serviceRate: 250,
      billingUnit: "HOURLY",
      units: 1,
      name: "Demo guest three",
      phone: "0000000003",
      partySize: 2,
      checkInAt: firstCheckIn,
      checkOutAt: firstCheckOut,
      billedHours: 2,
      serviceSubtotal: 500,
      snackSubtotal: 160,
      billTotal: 660,
      payment: "PAID",
      paidAt: firstCheckOut,
    },
    update: {},
  });
  await client.visit.upsert({
    where: { id: "seed-visit-pool" },
    create: {
      id: "seed-visit-pool",
      serviceId: "default-pool",
      serviceName: "Pool table",
      serviceRate: 350,
      billingUnit: "HOURLY",
      units: 1,
      name: "Demo guest four",
      phone: "0000000004",
      partySize: 3,
      checkInAt: secondCheckIn,
      checkOutAt: secondCheckOut,
      billedHours: 1,
      serviceSubtotal: 350,
      snackSubtotal: 150,
      billTotal: 500,
      payment: "PAID",
      paidAt: secondCheckOut,
    },
    update: {},
  });

  await client.snackOrder.upsert({
    where: { id: "seed-order-cola" },
    create: { id: "seed-order-cola", visitId: "seed-visit-ps5", snackItemId: "default-cola", snackName: "Cola", quantity: 2, unitPrice: 80 },
    update: {},
  });
  await client.snackOrder.upsert({
    where: { id: "seed-order-fries" },
    create: { id: "seed-order-fries", visitId: "seed-visit-pool", snackItemId: "default-fries", snackName: "Loaded fries", quantity: 1, unitPrice: 150 },
    update: {},
  });

  await seedDemoUsers(client);
  console.log("Playbox seed complete: services, snacks, sample bookings, visits, bills, and optional role accounts.");
};
