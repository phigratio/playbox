import { HttpError } from "wasp/server";
import { requireAdmin, requireStaff, requireUser } from "./access";
import { audit, changedFields } from "./audit";
import { withExclusiveLock } from "./db";
import { bookingInputSchema, parseInput, slotQuerySchema, type BookingInput, type SlotQuery } from "./schemas";
import type { CreateBooking, GetAvailableSlots } from "wasp/server/operations";
import { emailSender } from "wasp/server/email";

const DEFAULT_SETTINGS = {
  id: "default",
  brandName: "PLAYBOX",
  heroEyebrow: "Your next match starts here",
  heroTitleLine1: "Play hard.",
  heroTitleLine2: "Stay awhile.",
  heroBody: "Good games, good people, and snacks that arrive before the next round.",
  heroImageUrl: "/hero.jpg",
  tagline: "Good games, better company.",
  address: "Playbox Gaming Cafe",
  phone: "",
  timeZone: "Asia/Dhaka",
  currency: "BDT",
  openingTime: "12:00",
  closingTime: "23:00",
  openDays: "0,1,2,3,4,5,6",
  slotMinutes: 60,
  capacity: 32,
  checkInEarlyMinutes: 30,
  billingGraceMinutes: 0,
  billingIncrementMinutes: 60,
};

const DEFAULT_SNACKS = [
  { id: "default-cola", name: "Cola", category: "Drinks", price: 80, available: true },
  { id: "default-fries", name: "Loaded fries", category: "Snacks", price: 150, available: true },
  { id: "default-nachos", name: "Nachos", category: "Snacks", price: 180, available: true },
];

const DEFAULT_SERVICES = [
  { id: "default-pool", name: "Pool table", category: "Pool", description: "A private table for your group.", billingUnit: "HOURLY", price: 350, durationMinutes: 60, capacity: 2, active: true },
  { id: "default-ps5", name: "PS5 station", category: "Console", description: "Console time for your squad.", billingUnit: "HOURLY", price: 250, durationMinutes: 60, capacity: 4, active: true },
  { id: "default-pc", name: "PC gaming", category: "PC", description: "High-performance PC seats.", billingUnit: "HOURLY", price: 180, durationMinutes: 60, capacity: 12, active: true },
];

const MAX_BOOKING_DAYS_AHEAD = 90;
// Anti-spam (S-04, T-09): one phone number may hold this many upcoming online bookings at a time.
export const MAX_UPCOMING_ONLINE_PER_PHONE = 3;
const LIMITS = { name: 80, phone: 32, notes: 500 };
const PHONE_PATTERN = /^\+?[\d\s\-().]+$/;

const asNumber = (value: unknown) => Number(value ?? 0);
const dayFromKey = (key: string) => new Date(`${key}T00:00:00.000Z`);
// Strict 24-hour "HH:MM" parser; returns minutes since midnight or null.
const parseClock = (value: string) => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
// Last 10 digits, so local ("01712345678") and international ("+880 1712-345678") forms match.
export const phoneKey = (phone: string) => phone.replace(/\D/g, "").slice(-10);
// Billable minutes for an hourly session (T-15, Q14): the first `grace` minutes of any overrun are free, the
// rest is rounded up to whole increments, and at least one increment is always charged.
// Defaults (grace 0, increment 60) reproduce the original rule: every started hour is billed.
export function billableMinutes(elapsedMinutes: number, graceMinutes = 0, incrementMinutes = 60) {
  const increment = [15, 30, 60].includes(incrementMinutes) ? incrementMinutes : 60;
  const billable = Math.max(0, elapsedMinutes - Math.max(0, graceMinutes));
  return Math.max(1, Math.ceil(billable / increment)) * increment;
}

const isValidPhone = (phone: string) => phone.length <= LIMITS.phone && PHONE_PATTERN.test(phone) && phone.replace(/\D/g, "").length >= 6;
const isSupportedCurrency = (code: string) => {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    new Intl.NumberFormat("en", { style: "currency", currency: code });
    return true;
  } catch {
    return false;
  }
};
const toClock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const dateKeyInZone = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
};
const clockMinutesInZone = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  return Number(parts.find((part) => part.type === "hour")?.value) * 60 + Number(parts.find((part) => part.type === "minute")?.value);
};
function presentServices(savedServices: any[], activeOnly: boolean) {
  const savedById = new Map(savedServices.map((service) => [service.id, service]));
  const defaults = DEFAULT_SERVICES.map((service) => ({ ...service, ...(savedById.get(service.id) ?? {}) }));
  const custom = savedServices.filter((service) => !DEFAULT_SERVICES.some((starter) => starter.id === service.id));
  const services = [...defaults, ...custom].map((service) => ({ ...service, price: asNumber(service.price) }));
  return activeOnly ? services.filter((service) => service.active) : services;
}
const hourKeyInZone = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).formatToParts(date);
  return `${parts.find((part) => part.type === "hour")?.value}:00`;
};

const dayLabel = (day: Date | string) => new Date(day).toISOString().slice(0, 10);
const fmtMoney = (amount: unknown) => asNumber(amount).toLocaleString("en-US", { maximumFractionDigits: 2 });

// One lock per cafe day: unit and venue-wide player capacity both span services (T-14).
const bookingLockKey = (_serviceId: string, date: string) => `playbox:day:${date}`;

async function getSettings(context: any) {
  const settings = await context.entities.CafeSettings.findUnique({ where: { id: "default" } });
  return settings ?? DEFAULT_SETTINGS;
}

// persistStarter=false keeps read-only callers (public queries) from writing to the database.
async function getService(context: any, serviceId: string, allowInactive = false, persistStarter = true) {
  let service = await context.entities.CafeService.findUnique({ where: { id: serviceId } });
  if (!service) {
    const starter = DEFAULT_SERVICES.find((item) => item.id === serviceId);
    if (starter) {
      service = persistStarter
        ? await context.entities.CafeService.upsert({ where: { id: starter.id }, create: starter, update: {} })
        : starter;
    }
  }
  if (!service || (!allowInactive && !service.active)) throw new HttpError(404, "That cafe service is not available.");
  return { ...service, price: asNumber(service.price) };
}


function validateDateAndParty(date: string, partySize: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(dayFromKey(date).getTime())) {
    throw new HttpError(400, "Choose a valid booking date.");
  }
  if (!Number.isInteger(partySize) || partySize < 1) {
    throw new HttpError(400, "Party size must be at least one.");
  }
}

// Bookings may only be made from today (cafe time) up to MAX_BOOKING_DAYS_AHEAD days out.
function isWithinBookingWindow(date: string, timeZone: string) {
  const todayKey = dateKeyInZone(new Date(), timeZone);
  const lastDay = dayFromKey(todayKey);
  lastDay.setUTCDate(lastDay.getUTCDate() + MAX_BOOKING_DAYS_AHEAD);
  return date >= todayKey && date <= lastDay.toISOString().slice(0, 10);
}

// ---- One capacity model (Q11, Q12, U19, T-10) -------------------------------------------------
// Everything that occupies a service on a given cafe day, as minute intervals:
//  - confirmed bookings that have not checked in yet (checked-in bookings are counted through their visit,
//    completed ones have freed their units);
//  - on today only, guests on the floor: from check-in until the later of check-in + the service duration
//    and "now" (rounded up to 15 minutes), because an overrunning session still holds its unit.
type Occupant = { start: number; end: number; units: number; players: number; serviceId: string };
const STEP_MINUTES = 15;
const clockToMinutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

// Loads every occupant of the cafe day: all services, so the same list serves the per-service unit check
// (filter by serviceId) and the venue-wide player check (T-14, Q13).
async function loadDayOccupants(context: any, date: string, timeZone: string): Promise<Occupant[]> {
  const [bookings, savedServices] = await Promise.all([
    context.entities.Booking.findMany({ where: { bookingDay: dayFromKey(date), status: "CONFIRMED" } }),
    context.entities.CafeService.findMany ? context.entities.CafeService.findMany() : Promise.resolve([]),
  ]);
  const durations = new Map<string, number>(presentServices(savedServices, false).map((service: any) => [service.id, Number(service.durationMinutes)]));
  const occupants: Occupant[] = bookings.map((booking: any) => {
    const start = clockToMinutes(booking.startTime);
    return { start, end: start + Number(booking.durationMinutes ?? durations.get(booking.serviceId) ?? 60), units: Number(booking.units ?? 1), players: Number(booking.partySize ?? 1), serviceId: booking.serviceId };
  });
  const now = new Date();
  if (date === dateKeyInZone(now, timeZone)) {
    const nowMinutes = clockMinutesInZone(now, timeZone);
    const visits = await context.entities.Visit.findMany({ where: { checkOutAt: null } });
    for (const visit of visits) {
      const checkIn = new Date(visit.checkInAt);
      // Snapped outwards to the 15-minute grid the capacity checks step through: start rounds down, end up.
      const checkedInAt = dateKeyInZone(checkIn, timeZone) === date ? clockMinutesInZone(checkIn, timeZone) : 0;
      const start = Math.floor(checkedInAt / STEP_MINUTES) * STEP_MINUTES;
      const end = Math.ceil(Math.max(checkedInAt + (durations.get(visit.serviceId) ?? 60), nowMinutes + 1) / STEP_MINUTES) * STEP_MINUTES;
      occupants.push({ start, end, units: Number(visit.units ?? 1), players: Number(visit.partySize ?? 1), serviceId: visit.serviceId });
    }
  }
  return occupants;
}

// Capacity still free during every 15-minute step of [from, to), counting `field` (units or players).
function freeCapacity(occupants: Occupant[], capacity: number, from: number, to: number, field: "units" | "players") {
  let free = capacity;
  for (let minute = from; minute < to; minute += STEP_MINUTES) {
    const used = occupants.reduce((total, occupant) => (minute >= occupant.start && minute < occupant.end ? total + occupant[field] : total), 0);
    free = Math.min(free, capacity - used);
  }
  return free;
}
const freeUnits = (occupants: Occupant[], serviceId: string, capacity: number, from: number, to: number) =>
  freeCapacity(occupants.filter((occupant) => occupant.serviceId === serviceId), capacity, from, to, "units");
const freePlayers = (occupants: Occupant[], capacity: number, from: number, to: number) => freeCapacity(occupants, capacity, from, to, "players");
const VENUE_FULL = "The cafe is at its player limit for part of this time. Choose another slot or a smaller group.";

// Closed dates (T-24): returns the note (or "") when the cafe is closed that day, else null.
async function closedNote(context: any, date: string): Promise<string | null> {
  const closed = context.entities.ClosedDay ? await context.entities.ClosedDay.findUnique({ where: { date: dayFromKey(date) } }) : null;
  return closed ? (closed.note ?? "") : null;
}
export const MAX_SESSIONS = 3;

// `sessions` books 1–3 back-to-back sessions of the service (T-24); `lengthOverride` re-checks an existing
// booking with the length it was made with.
async function findSlot(context: any, date: string, startTime: string, partySize: number, serviceId: string, units: number, sessions = 1, lengthOverride?: number) {
  validateDateAndParty(date, partySize);
  const settings = await getSettings(context);
  if (partySize > Number(settings.capacity)) throw new HttpError(400, "This group is larger than the cafe's configured player limit.");
  const service = await getService(context, serviceId);
  if (!Number.isInteger(units) || units < 1 || units > service.capacity) throw new HttpError(400, "Choose a valid number of service units.");
  if (!isWithinBookingWindow(date, settings.timeZone)) {
    throw new HttpError(400, `Choose a date between today and ${MAX_BOOKING_DAYS_AHEAD} days from now.`);
  }
  const day = dayFromKey(date);
  const dayKey = String(day.getUTCDay());
  if (!String(settings.openDays).split(",").includes(dayKey)) {
    throw new HttpError(400, "Playbox is closed on that day.");
  }
  const closed = await closedNote(context, date);
  if (closed !== null) throw new HttpError(400, `Playbox is closed on that day${closed ? ` (${closed})` : ""}. Choose another date.`);
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > MAX_SESSIONS) throw new HttpError(400, `Choose 1 to ${MAX_SESSIONS} sessions.`);
  const length = lengthOverride ?? Number(service.durationMinutes) * sessions;

  const [openHour, openMinute] = String(settings.openingTime).split(":").map(Number);
  const [closeHour, closeMinute] = String(settings.closingTime).split(":").map(Number);
  const openAt = openHour * 60 + openMinute;
  const closeAt = closeHour * 60 + closeMinute;
  const requestedMinutes = parseClock(startTime);
  const step = Math.max(15, Number(settings.slotMinutes));
  if (requestedMinutes === null || requestedMinutes < openAt || requestedMinutes + length > closeAt || (requestedMinutes - openAt) % step !== 0) {
    throw new HttpError(400, "That time is outside the available booking slots.");
  }
  if (date === dateKeyInZone(new Date(), settings.timeZone)) {
    if (requestedMinutes <= clockMinutesInZone(new Date(), settings.timeZone)) {
      throw new HttpError(400, "Choose a future time.");
    }
  }

  const occupants = await loadDayOccupants(context, date, settings.timeZone);
  const requestedEnd = requestedMinutes + length;
  if (freeUnits(occupants, service.id, service.capacity, requestedMinutes, requestedEnd) < units) {
    throw new HttpError(409, "That service is fully booked for part of this time. Choose another slot.");
  }
  if (freePlayers(occupants, Number(settings.capacity), requestedMinutes, requestedEnd) < partySize) throw new HttpError(409, VENUE_FULL);
  return { settings, day, service, length };
}

// Optional Cloudflare Turnstile check for public bookings (S-04). Off unless TURNSTILE_SECRET_KEY is set;
// the client shows the widget when REACT_APP_TURNSTILE_SITE_KEY is set.
async function verifyTurnstile(token: unknown) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return;
  if (typeof token !== "string" || !token || token.length > 2048) throw new HttpError(400, "Please complete the human check and try again.");
  let outcome: any = null;
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(5000),
    });
    outcome = await response.json();
  } catch (error) {
    console.error("[turnstile] verification request failed", error);
    throw new HttpError(503, "We couldn't verify the human check. Try again in a moment or call the cafe.");
  }
  if (!outcome?.success) throw new HttpError(400, "The human check failed. Please try again.");
}

async function createBookingRecord(args: any, context: any, source: "ONLINE" | "PHONE") {
  const name = String(args.name ?? "").trim();
  const phone = String(args.phone ?? "").trim();
  const date = String(args.date ?? "");
  const startTime = String(args.startTime ?? "");
  const partySize = Number(args.partySize);
  const serviceId = String(args.serviceId ?? "default-ps5");
  const units = Number(args.units ?? 1);
  const sessions = Number(args.sessions ?? 1);
  const notes = args.notes ? String(args.notes).trim() : "";
  if (name.length < 2 || name.length > LIMITS.name || !isValidPhone(phone)) {
    throw new HttpError(400, "Enter a name and a valid phone number.");
  }
  if (notes.length > LIMITS.notes) throw new HttpError(400, `Notes must be ${LIMITS.notes} characters or fewer.`);
  if (source === "ONLINE") await verifyTurnstile(args.turnstileToken);
  const key = phoneKey(phone);
  // The capacity check and the insert must run under one lock, or concurrent requests can overbook.
  // Online bookings also lock the phone number so the per-phone cap can't be raced.
  const locks = source === "ONLINE" ? [bookingLockKey(serviceId, date), `playbox:phone:${key}`] : bookingLockKey(serviceId, date);
  return withExclusiveLock(context, locks, async (entities) => {
    const { day, service, settings, length } = await findSlot({ ...context, entities }, date, startTime, partySize, serviceId, units, sessions);
    if (source === "ONLINE") {
      const upcoming = await entities.Booking.count({
        where: { phoneKey: key, source: "ONLINE", status: "CONFIRMED", bookingDay: { gte: dayFromKey(dateKeyInZone(new Date(), settings.timeZone)) } },
      });
      if (upcoming >= MAX_UPCOMING_ONLINE_PER_PHONE) {
        throw new HttpError(429, `This phone number already has ${MAX_UPCOMING_ONLINE_PER_PHONE} upcoming online bookings. Call the cafe to book more.`);
      }
    }
    const booking = await entities.Booking.create({
      data: {
        serviceId: service.id,
        serviceName: service.name,
        serviceRate: service.price,
        billingUnit: service.billingUnit,
        durationMinutes: length,
        units,
        name,
        phone,
        phoneKey: key,
        // Signed-in customers' online bookings are linked to their account (T-20).
        userId: source === "ONLINE" && context.user && !context.user.disabled ? context.user.id : null,
        bookingDay: day,
        startTime,
        partySize,
        source,
        notes: notes || null,
      },
    });
    await audit(context, {
      action: source === "PHONE" ? "booking.create.phone" : "booking.create.online",
      entity: "Booking",
      entityId: booking.id,
      summary: `${source === "PHONE" ? "Phone" : "Online"} booking: ${name}, ${service.name} × ${units}, ${date} ${startTime}`,
      details: { phone, partySize, units, serviceId: service.id },
    }, entities);
    return booking;
  });
}

export const getPublicCafeData = async (_args: unknown, context: any) => {
  const [settings, savedSnacks, savedServices] = await Promise.all([
    getSettings(context),
    context.entities.SnackItem.findMany({ where: { available: true }, orderBy: { category: "asc" } }),
    context.entities.CafeService.findMany({ orderBy: [{ category: "asc" }, { name: "asc" }] }),
  ]);
  return {
    settings,
    snacks: savedSnacks.length
      ? savedSnacks.map((snack: any) => ({ ...snack, price: asNumber(snack.price) }))
      : DEFAULT_SNACKS,
    services: presentServices(savedServices, true),
  };
};

export const getAvailableSlots: GetAvailableSlots<SlotQuery, any> = async (rawArgs, context: any) => {
  const args = parseInput(slotQuerySchema, rawArgs);
  const date = String(args?.date ?? "");
  const partySize = Math.max(1, Number(args?.partySize ?? 1));
  const serviceId = String(args?.serviceId ?? "default-ps5");
  const units = Math.max(1, Number(args?.units ?? 1));
  const sessions = Number(args?.sessions ?? 1);
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > MAX_SESSIONS) throw new HttpError(400, `Choose 1 to ${MAX_SESSIONS} sessions.`);
  validateDateAndParty(date, partySize);
  if (!Number.isInteger(units)) throw new HttpError(400, "Choose a valid number of service units.");
  const settings = await getSettings(context);
  if (partySize > Number(settings.capacity)) throw new HttpError(400, "This group is larger than the cafe's configured player limit.");
  const service = await getService(context, serviceId, false, false);
  const day = dayFromKey(date);
  if (!isWithinBookingWindow(date, settings.timeZone) || !String(settings.openDays).split(",").includes(String(day.getUTCDay()))) {
    return { settings, service, slots: [] };
  }
  const closed = await closedNote(context, date);
  if (closed !== null) return { settings, service, slots: [], closed: closed || "Closed" };
  const length = Number(service.durationMinutes) * sessions;

  const [openHour, openMinute] = String(settings.openingTime).split(":").map(Number);
  const [closeHour, closeMinute] = String(settings.closingTime).split(":").map(Number);
  const openAt = openHour * 60 + openMinute;
  const closeAt = closeHour * 60 + closeMinute;
  const step = Math.max(15, Number(settings.slotMinutes));
  const occupants = await loadDayOccupants(context, date, settings.timeZone);

  const now = new Date();
  const todayKey = dateKeyInZone(now, settings.timeZone);
  const nowMinutes = clockMinutesInZone(now, settings.timeZone);
  const slots: Array<{ startTime: string; spotsLeft: number }> = [];
  for (let minute = openAt; minute + length <= closeAt; minute += step) {
    if (date === todayKey && minute <= nowMinutes) continue;
    const spotsLeft = freeUnits(occupants, service.id, service.capacity, minute, minute + length);
    if (spotsLeft >= units && freePlayers(occupants, Number(settings.capacity), minute, minute + length) >= partySize) slots.push({ startTime: toClock(minute), spotsLeft });
  }
  return { settings, service, slots };
};

export const createBooking: CreateBooking<BookingInput, any> = async (rawArgs, context: any) => {
  const booking = await createBookingRecord(parseInput(bookingInputSchema, rawArgs), context, "ONLINE");
  // Best effort, after the booking has committed: never fails or delays the booking itself (T-21).
  if (booking.userId && context.user?.email) void sendBookingConfirmation(context, booking, context.user.email);
  return booking;
};

async function sendBookingConfirmation(context: any, booking: any, to: string) {
  try {
    const settings = await getSettings(context);
    const reference = booking.id.slice(0, 8).toUpperCase();
    const when = `${new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(booking.bookingDay))} at ${booking.startTime}`;
    const lines = [
      `You're booked at ${settings.brandName}.`,
      `${booking.serviceName} × ${booking.units} for ${booking.partySize} ${booking.partySize === 1 ? "player" : "players"}, ${when}.`,
      `Reference: ${reference}`,
      `Manage or cancel it (until ${SELF_CANCEL_CUTOFF_MINUTES} minutes before) from My bookings, or with your reference and phone number on the booking lookup page.`,
      settings.address ? `Find us: ${settings.address}` : "",
    ].filter(Boolean);
    await emailSender.send({
      to,
      subject: `Your ${settings.brandName} booking ${reference}`,
      text: lines.join("\n\n"),
      html: lines.map((line) => `<p>${line.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string)}</p>`).join(""),
    });
  } catch (error) {
    console.error("[booking] confirmation email failed", error instanceof Error ? error.message : error);
  }
}

// Decimal columns arrive as Prisma.Decimal; the client expects plain numbers.
const presentVisit = (visit: any) => ({
  ...visit,
  serviceRate: asNumber(visit.serviceRate),
  serviceSubtotal: visit.serviceSubtotal == null ? null : asNumber(visit.serviceSubtotal),
  snackSubtotal: visit.snackSubtotal == null ? null : asNumber(visit.snackSubtotal),
  billTotal: visit.billTotal == null ? null : asNumber(visit.billTotal),
  discountAmount: visit.discountAmount == null ? null : asNumber(visit.discountAmount),
  snackOrders: (visit.snackOrders ?? []).map((order: any) => ({ ...order, unitPrice: asNumber(order.unitPrice) })),
});

export const getAdminOverview = async (_args: unknown, context: any) => {
  requireStaff(context);
  const isAdmin = context.user.role === "ADMIN";
  const settings = await getSettings(context);
  const todayKey = dateKeyInZone(new Date(), settings.timeZone);
  const today = dayFromKey(todayKey);
  const weekStart = new Date(today);
  weekStart.setUTCDate(weekStart.getUTCDate() - 6);
  const [bookings, visits, savedSnacks, savedServices, floorVisits, unpaidBills] = await Promise.all([
    context.entities.Booking.findMany({
      // Upcoming bookings, plus last week's still-CONFIRMED ones so staff can check them in or mark no-shows.
      where: { OR: [{ bookingDay: { gte: today }, status: { notIn: ["CANCELLED", "NO_SHOW"] } }, { bookingDay: { gte: weekStart, lt: today }, status: "CONFIRMED" }] },
      orderBy: [{ bookingDay: "asc" }, { startTime: "asc" }],
      take: 100,
      include: { visit: true },
    }),
    context.entities.Visit.findMany({
      where: { checkInAt: { gte: weekStart } },
      orderBy: { checkInAt: "desc" },
      include: { snackOrders: true },
    }),
    context.entities.SnackItem.findMany({ orderBy: { category: "asc" } }),
    context.entities.CafeService.findMany({ orderBy: [{ category: "asc" }, { name: "asc" }] }),
    // The floor and the unpaid ledger ignore the 7-day reporting window: a forgotten session or an old
    // unpaid bill must stay visible until someone deals with it (Q18, F-03).
    context.entities.Visit.findMany({ where: { checkOutAt: null }, orderBy: { checkInAt: "asc" }, include: { snackOrders: true } }),
    context.entities.Visit.findMany({ where: { checkOutAt: { not: null }, payment: "UNPAID" }, orderBy: { checkOutAt: "asc" }, include: { snackOrders: true } }),
  ]);
  const completed = visits.filter((visit: any) => visit.checkOutAt && visit.billTotal != null);
  const totalRevenue = completed.reduce((sum: number, visit: any) => sum + asNumber(visit.billTotal), 0);
  const dailyRevenue = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(weekStart);
    day.setUTCDate(day.getUTCDate() + index);
    const key = day.toISOString().slice(0, 10);
    const revenue = completed
      .filter((visit: any) => dateKeyInZone(visit.checkOutAt, settings.timeZone) === key)
      .reduce((sum: number, visit: any) => sum + asNumber(visit.billTotal), 0);
    return { date: key, revenue };
  });
  const serviceTotals = new Map<string, { serviceName: string; visits: number; sales: number }>();
  const serviceHours = new Map<string, { serviceName: string; hour: string; visits: number; sales: number }>();
  for (const visit of visits) {
    const serviceName = visit.serviceName || "Other";
    const serviceSales = asNumber(visit.serviceSubtotal);
    const total = serviceTotals.get(serviceName) ?? { serviceName, visits: 0, sales: 0 };
    total.visits += 1;
    total.sales += serviceSales;
    serviceTotals.set(serviceName, total);
    const hour = hourKeyInZone(visit.checkInAt, settings.timeZone);
    const key = `${serviceName}:${hour}`;
    const bucket = serviceHours.get(key) ?? { serviceName, hour, visits: 0, sales: 0 };
    bucket.visits += 1;
    bucket.sales += serviceSales;
    serviceHours.set(key, bucket);
  }
  const snackCounts = new Map<string, { name: string; quantity: number; sales: number }>();
  for (const visit of visits) {
    for (const order of visit.snackOrders) {
      const current = snackCounts.get(order.snackName) ?? { name: order.snackName, quantity: 0, sales: 0 };
      current.quantity += order.quantity;
      current.sales += order.quantity * asNumber(order.unitPrice);
      snackCounts.set(order.snackName, current);
    }
  }
  const bookingsToday = bookings.filter((booking: any) => booking.bookingDay.toISOString().slice(0, 10) === todayKey);
  const visitsToday = visits.filter((visit: any) => dateKeyInZone(visit.checkInAt, settings.timeZone) === todayKey);
  return {
    settings,
    bookings: bookings.slice(0, 50).map((booking: any) => ({ ...booking, visit: booking.visit ?? null })),
    visits: visits.slice(0, 40).map(presentVisit),
    activeVisits: floorVisits.map(presentVisit),
    unpaidVisits: unpaidBills.map(presentVisit),
    outstanding: {
      count: unpaidBills.length,
      total: unpaidBills.reduce((sum: number, visit: any) => sum + asNumber(visit.billTotal), 0),
      oldestCheckOutAt: unpaidBills[0]?.checkOutAt ?? null,
    },
    snacks: savedSnacks.length
      ? savedSnacks.map((snack: any) => ({ ...snack, price: asNumber(snack.price) }))
      : DEFAULT_SNACKS,
    services: presentServices(savedServices, false),
    analytics: {
      totalRevenue: isAdmin ? totalRevenue : null,
      visitsThisWeek: isAdmin ? visits.length : null,
      bookingsToday: bookingsToday.length,
      visitsToday: visitsToday.length,
      activeVisits: floorVisits.length,
      averageSpend: isAdmin && completed.length ? totalRevenue / completed.length : null,
      dailyRevenue: isAdmin ? dailyRevenue : [],
      topSnacks: isAdmin ? [...snackCounts.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 5) : [],
      serviceSales: isAdmin ? [...serviceTotals.values()].sort((a, b) => b.sales - a.sales) : [],
      serviceByHour: isAdmin ? [...serviceHours.values()].sort((a, b) => b.visits - a.visits || b.sales - a.sales) : [],
    },
  };
};

export const createPhoneBooking = async (args: any, context: any) => {
  requireStaff(context);
  return createBookingRecord(args, context, "PHONE");
};

export const checkInGuest = async (args: any, context: any) => {
  requireStaff(context);
  const settings = await getSettings(context);
  const todayKey = dateKeyInZone(new Date(), settings.timeZone);
  if (args.bookingId) {
    const bookingId = String(args.bookingId);
    const found = await context.entities.Booking.findUnique({ where: { id: bookingId } });
    if (!found) throw new HttpError(404, "Booking not found or cancelled.");
    // Same lock as new bookings and walk-ins for this service today; the booking is re-read inside it
    // so two staff pressing "Check in" at once cannot create two visits.
    return withExclusiveLock(context, bookingLockKey(found.serviceId, todayKey), async (entities) => {
      const booking = await entities.Booking.findUnique({ where: { id: bookingId }, include: { visit: true } });
      if (!booking || booking.status === "CANCELLED") throw new HttpError(404, "Booking not found or cancelled.");
      if (booking.visit) throw new HttpError(409, "This booking already has a check-in record.");
      if (booking.status === "NO_SHOW") throw new HttpError(409, "This booking was marked as a no-show. Seat the guest as a walk-in instead.");
      // Only on the booking day, from checkInEarlyMinutes before the start (Q15, F-10).
      const bookingKey = dayLabel(booking.bookingDay);
      if (bookingKey !== todayKey) {
        throw new HttpError(409, bookingKey > todayKey ? `This booking is for ${bookingKey}. Check it in on the day.` : `This booking was for ${bookingKey}. Mark it as a no-show and seat the guest as a walk-in.`);
      }
      const early = Number(settings.checkInEarlyMinutes ?? 30);
      const opensAt = clockToMinutes(booking.startTime) - early;
      if (clockMinutesInZone(new Date(), settings.timeZone) < opensAt) {
        throw new HttpError(409, `Check-in for this booking opens at ${toClock(Math.max(0, opensAt))}${early ? ` (${early} minutes before ${booking.startTime})` : ""}.`);
      }
      const visit = await entities.Visit.create({
        data: {
          serviceId: booking.serviceId,
          serviceName: booking.serviceName,
          serviceRate: booking.serviceRate,
          billingUnit: booking.billingUnit,
          units: booking.units,
          bookingId: booking.id,
          name: booking.name,
          phone: booking.phone,
          partySize: booking.partySize,
        },
      });
      await entities.Booking.update({ where: { id: booking.id }, data: { status: "CHECKED_IN" } });
      await audit(context, { action: "visit.checkin.booking", entity: "Visit", entityId: visit.id, summary: `Checked in ${booking.name} (${booking.serviceName} × ${booking.units}) from booking ${booking.id.slice(0, 8).toUpperCase()}`, details: { bookingId: booking.id } }, entities);
      return visit;
    });
  }
  const service = await getService(context, String(args.serviceId ?? ""));
  const name = String(args.name ?? "").trim();
  const partySize = Number(args.partySize ?? 1);
  const units = Number(args.units ?? 1);
  const walkInPhone = String(args.phone ?? "").trim();
  if (name.length < 2 || name.length > LIMITS.name || !Number.isInteger(partySize) || partySize < 1) throw new HttpError(400, "Enter a guest name and a valid player count.");
  if (walkInPhone && !isValidPhone(walkInPhone)) throw new HttpError(400, "Enter a valid phone number or leave it blank.");
  if (!Number.isInteger(units) || units < 1 || units > service.capacity) throw new HttpError(400, "Choose a valid number of service units.");
  // Walk-ins take the same per-service, per-day lock as bookings so concurrent check-ins cannot both
  // pass the capacity check (S-05).
  return withExclusiveLock(context, bookingLockKey(service.id, todayKey), async (entities) => {
    // A walk-in takes a unit from now for one session, so it must not collide with guests on the floor
    // or with bookings that start during that session (Q11).
    const nowMinutes = clockMinutesInZone(new Date(), settings.timeZone);
    const from = Math.floor(nowMinutes / STEP_MINUTES) * STEP_MINUTES;
    const occupants = await loadDayOccupants({ ...context, entities }, todayKey, settings.timeZone);
    const free = freeUnits(occupants, service.id, service.capacity, from, from + Number(service.durationMinutes));
    if (free < units) {
      const floorOnly = freeUnits(occupants.filter((occupant) => occupant.start <= from), service.id, service.capacity, from, from + STEP_MINUTES);
      throw new HttpError(409, floorOnly >= units
        ? `Only ${Math.max(0, free)} unit${free === 1 ? "" : "s"} free for a full session: the rest are booked soon. Offer a shorter session or another service.`
        : "That service is at capacity right now.");
    }
    if (partySize > Number(settings.capacity) || freePlayers(occupants, Number(settings.capacity), from, from + Number(service.durationMinutes)) < partySize) {
      throw new HttpError(409, "The cafe is at its player limit for this session. Seat a smaller group or wait for a table to free up.");
    }
    const visit = await entities.Visit.create({
      data: { serviceId: service.id, serviceName: service.name, serviceRate: service.price, billingUnit: service.billingUnit, units, bookingId: null, name, phone: walkInPhone, partySize },
    });
    await audit(context, { action: "visit.checkin.walkin", entity: "Visit", entityId: visit.id, summary: `Walk-in: ${name}, ${service.name} × ${units}, ${partySize} players` }, entities);
    return visit;
  });
};

const visitLockKey = (visitId: string) => `playbox:visit:${visitId}`;

export const checkOutGuest = async (args: any, context: any) => {
  requireStaff(context);
  const visitId = String(args.visitId ?? "");
  // Locked and transactional: the bill and the booking status are written together, exactly once.
  return withExclusiveLock(context, visitLockKey(visitId), async (entities) => {
    const visit = await entities.Visit.findUnique({ where: { id: visitId }, include: { snackOrders: true } });
    if (!visit || visit.checkOutAt) throw new HttpError(404, "Active visit not found.");
    const now = new Date();
    const settings = await getSettings({ ...context, entities });
    const elapsedMinutes = Math.ceil((now.getTime() - new Date(visit.checkInAt).getTime()) / 60_000);
    const billedMinutes = billableMinutes(elapsedMinutes, Number(settings.billingGraceMinutes ?? 0), Number(settings.billingIncrementMinutes ?? 60));
    const billedHours = Math.ceil(billedMinutes / 60);
    const serviceSubtotal = visit.billingUnit === "HOURLY"
      ? Math.round(asNumber(visit.serviceRate) * (billedMinutes / 60) * visit.units * 100) / 100
      : asNumber(visit.serviceRate) * visit.units;
    const snackSubtotal = visit.snackOrders.reduce((sum: number, order: any) => sum + order.quantity * asNumber(order.unitPrice), 0);
    const billTotal = Math.round((serviceSubtotal + snackSubtotal) * 100) / 100;
    const updated = await entities.Visit.update({
      where: { id: visit.id },
      data: { checkOutAt: now, billedHours, billedMinutes, serviceSubtotal, snackSubtotal, billTotal },
    });
    if (visit.bookingId) await entities.Booking.update({ where: { id: visit.bookingId }, data: { status: "COMPLETED" } });
    await audit(context, { action: "visit.checkout", entity: "Visit", entityId: visit.id, summary: `Checked out ${visit.name}: ${billedMinutes % 60 ? `${billedMinutes} min` : `${billedHours} hr`}, bill ${fmtMoney(billTotal)}`, details: { elapsedMinutes, billedMinutes, serviceSubtotal, snackSubtotal, billTotal } }, entities);
    return { ...updated, billedHours, billedMinutes, serviceSubtotal, snackSubtotal, billTotal };
  });
};

export const addSnackCharge = async (args: any, context: any) => {
  requireStaff(context);
  const visitId = String(args.visitId ?? "");
  const itemId = String(args.snackItemId ?? "");
  const quantity = Number(args.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw new HttpError(400, "Quantity must be between 1 and 50.");
  const visit = await context.entities.Visit.findUnique({ where: { id: visitId } });
  if (!visit || visit.checkOutAt) throw new HttpError(404, "Active visit not found.");
  let item = await context.entities.SnackItem.findUnique({ where: { id: itemId } });
  if (!item) {
    const defaults = DEFAULT_SNACKS.find((snack) => snack.id === itemId);
    if (defaults) item = await context.entities.SnackItem.create({ data: defaults });
  }
  if (!item || !item.available) throw new HttpError(404, "Menu item is unavailable.");
  const order = await context.entities.SnackOrder.create({
    data: { visitId, snackItemId: item.id, snackName: item.name, quantity, unitPrice: item.price },
  });
  await audit(context, { action: "visit.snack", entity: "Visit", entityId: visitId, summary: `Added ${quantity} × ${item.name} to ${visit.name}'s tab (${fmtMoney(asNumber(item.price) * quantity)})`, details: { snackItemId: item.id, quantity, unitPrice: asNumber(item.price) } });
  return order;
};

export const markVisitPaid = async (args: any, context: any) => {
  requireStaff(context);
  const visitId = String(args.visitId ?? "");
  return withExclusiveLock(context, visitLockKey(visitId), async (entities) => {
    const visit = await entities.Visit.findUnique({ where: { id: visitId } });
    if (!visit || !visit.checkOutAt || visit.billTotal == null) throw new HttpError(400, "Check out this guest before recording payment.");
    if (visit.payment === "PAID") throw new HttpError(409, "Payment for this visit was already recorded.");
    const method = String(args.method ?? "CASH").toUpperCase();
    if (!PAYMENT_METHODS.includes(method)) throw new HttpError(400, "Choose cash, card, bKash, Nagad, or other.");
    const paid = await entities.Visit.update({ where: { id: visit.id }, data: { payment: "PAID", paidAt: new Date(), paymentMethod: method } });
    await audit(context, { action: "visit.paid", entity: "Visit", entityId: visit.id, summary: `Payment recorded: ${visit.name}, ${fmtMoney(visit.billTotal)} (${method.toLowerCase()})`, details: { amount: asNumber(visit.billTotal), method } }, entities);
    return paid;
  });
};

export const updateCafeSettings = async (args: any, context: any) => {
  requireAdmin(context);
  const openingTime = String(args.openingTime ?? "");
  const closingTime = String(args.closingTime ?? "");
  const slotMinutes = Number(args.slotMinutes);
  const capacity = Number(args.capacity);
  const checkInEarlyMinutes = Number(args.checkInEarlyMinutes ?? DEFAULT_SETTINGS.checkInEarlyMinutes);
  const billingGraceMinutes = Number(args.billingGraceMinutes ?? DEFAULT_SETTINGS.billingGraceMinutes);
  const billingIncrementMinutes = Number(args.billingIncrementMinutes ?? DEFAULT_SETTINGS.billingIncrementMinutes);
  const openDays = String(args.openDays ?? "");
  const content = {
    brandName: String(args.brandName ?? "PLAYBOX").trim().slice(0, 40) || "PLAYBOX",
    heroEyebrow: String(args.heroEyebrow ?? "").trim().slice(0, 70),
    heroTitleLine1: String(args.heroTitleLine1 ?? "").trim().slice(0, 50),
    heroTitleLine2: String(args.heroTitleLine2 ?? "").trim().slice(0, 50),
    heroBody: String(args.heroBody ?? "").trim().slice(0, 240),
    heroImageUrl: String(args.heroImageUrl ?? "").trim().slice(0, 500),
    tagline: String(args.tagline ?? "").trim().slice(0, 100),
    address: String(args.address ?? "").trim().slice(0, 120),
    timeZone: String(args.timeZone ?? "Asia/Dhaka").trim().slice(0, 64),
  };
  const currency = String(args.currency ?? "BDT").trim().toUpperCase();
  const phone = String(args.phone ?? "").trim();
  const openAt = parseClock(openingTime);
  const closeAt = parseClock(closingTime);
  if (openAt === null || closeAt === null || openAt >= closeAt) throw new HttpError(400, "Opening and closing times are invalid.");
  if (!isSupportedCurrency(currency)) throw new HttpError(400, "Enter a three-letter ISO currency code, such as BDT.");
  if (phone && !isValidPhone(phone)) throw new HttpError(400, "Enter a valid cafe phone number or leave it blank.");
  if (![30, 60, 90, 120].includes(slotMinutes) || !Number.isInteger(capacity) || capacity < 1 || capacity > 500 || !/^[0-6](,[0-6])*$/.test(openDays)) {
    throw new HttpError(400, "Check slot length, player capacity, and open days.");
  }
  if (!Number.isInteger(checkInEarlyMinutes) || checkInEarlyMinutes < 0 || checkInEarlyMinutes > 240) {
    throw new HttpError(400, "Early check-in must be between 0 and 240 minutes.");
  }
  if (!Number.isInteger(billingGraceMinutes) || billingGraceMinutes < 0 || billingGraceMinutes > 30 || ![15, 30, 60].includes(billingIncrementMinutes)) {
    throw new HttpError(400, "Billing grace must be 0–30 minutes and the increment 15, 30, or 60 minutes.");
  }
  if (!content.heroTitleLine1 || !content.heroTitleLine2 || !content.heroBody || !content.heroImageUrl || !(/^https:\/\/\S+$/.test(content.heroImageUrl) || /^\/(?!\/)\S*$/.test(content.heroImageUrl))) {
    throw new HttpError(400, "Add both headline lines, supporting copy, and an HTTPS image URL or a site path such as /hero.jpg.");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: content.timeZone }).format(new Date());
  } catch {
    throw new HttpError(400, "Enter a valid IANA timezone, such as Asia/Dhaka.");
  }
  const next = { ...content, openingTime, closingTime, slotMinutes, capacity, openDays, phone, currency, checkInEarlyMinutes, billingGraceMinutes, billingIncrementMinutes };
  const before = await context.entities.CafeSettings.findUnique({ where: { id: "default" } });
  const changes = changedFields(before ?? DEFAULT_SETTINGS, next);
  const saved = await context.entities.CafeSettings.upsert({
    where: { id: "default" },
    create: { id: "default", ...next },
    update: next,
  });
  if (Object.keys(changes).length) {
    await audit(context, { action: "settings.update", entity: "CafeSettings", entityId: "default", summary: `Cafe settings changed: ${Object.keys(changes).join(", ")}`, details: { changes } });
  }
  return saved;
};

export const saveSnackItem = async (args: any, context: any) => {
  requireAdmin(context);
  const name = String(args.name ?? "").trim();
  const price = Number(args.price);
  if (name.length < 2 || name.length > 60 || !Number.isFinite(price) || price < 0 || price > 100000) throw new HttpError(400, "Enter a menu name and a valid price.");
  const data = { name, category: String(args.category ?? "Snacks").trim().slice(0, 30) || "Snacks", price, available: Boolean(args.available ?? true) };
  const id = args.id ? String(args.id) : "";
  const before = id ? await context.entities.SnackItem.findUnique({ where: { id } }) : null;
  const changes = changedFields(before, data);
  const saved = id
    ? await context.entities.SnackItem.upsert({ where: { id }, create: { id, ...data }, update: data })
    : await context.entities.SnackItem.create({ data });
  if (!before || Object.keys(changes).length) {
    const verb = !before ? "Added" : "available" in changes && Object.keys(changes).length === 1 ? (data.available ? "Showed" : "Hid") : "Updated";
    await audit(context, { action: before ? "snack.update" : "snack.create", entity: "SnackItem", entityId: saved.id, summary: `${verb} menu item ${name} (${fmtMoney(price)})`, details: before ? { changes } : { ...data } });
  }
  return saved;
};

export const saveCafeService = async (args: any, context: any) => {
  requireAdmin(context);
  const name = String(args.name ?? "").trim();
  const price = Number(args.price);
  const durationMinutes = Number(args.durationMinutes);
  const capacity = Number(args.capacity);
  const billingUnit = String(args.billingUnit ?? "HOURLY");
  if (name.length < 2 || name.length > 60 || !Number.isFinite(price) || price < 0 || price > 100000) throw new HttpError(400, "Enter a service name and valid price.");
  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 480 || durationMinutes % 15 !== 0 || !Number.isInteger(capacity) || capacity < 1 || capacity > 500) {
    throw new HttpError(400, "Duration must be 15-minute increments and capacity must be at least one.");
  }
  if (!["HOURLY", "FIXED_SESSION"].includes(billingUnit)) throw new HttpError(400, "Choose hourly or fixed-session pricing.");
  const data = {
    name,
    category: String(args.category ?? "Games").trim().slice(0, 40) || "Games",
    description: String(args.description ?? "").trim().slice(0, 200),
    billingUnit,
    price,
    durationMinutes,
    capacity,
    active: Boolean(args.active ?? true),
  };
  const id = args.id ? String(args.id) : "";
  const before = id ? await context.entities.CafeService.findUnique({ where: { id } }) : null;
  const changes = changedFields(before, data);
  const saved = id
    ? await context.entities.CafeService.upsert({ where: { id }, create: { id, ...data }, update: data })
    : await context.entities.CafeService.create({ data });
  if (!before || Object.keys(changes).length) {
    const verb = !before ? "Added" : "active" in changes && Object.keys(changes).length === 1 ? (data.active ? "Showed" : "Hid") : "Updated";
    await audit(context, { action: before ? "service.update" : "service.create", entity: "CafeService", entityId: saved.id, summary: `${verb} service ${name} (${fmtMoney(price)} ${billingUnit === "HOURLY" ? "per unit-hour" : "per session"})`, details: before ? { changes } : { ...data } });
  }
  return saved;
};

export const updateBookingStatus = async (args: any, context: any) => {
  requireStaff(context);
  const id = String(args.bookingId ?? "");
  const status = String(args.status ?? "");
  if (!["CONFIRMED", "CANCELLED", "NO_SHOW"].includes(status)) throw new HttpError(400, "Choose a valid booking status.");
  const booking = await context.entities.Booking.findUnique({ where: { id }, include: { visit: true } });
  if (!booking || booking.visit) throw new HttpError(404, "This booking can no longer be changed.");
  if (status === "NO_SHOW") {
    // Only a confirmed booking whose start time has passed can be a no-show; it frees the units (F-10).
    if (booking.status !== "CONFIRMED") throw new HttpError(409, "Only confirmed bookings can be marked as no-shows.");
    const settings = await getSettings(context);
    const now = new Date();
    const todayKey = dateKeyInZone(now, settings.timeZone);
    const bookingKey = dayLabel(booking.bookingDay);
    if (bookingKey > todayKey || (bookingKey === todayKey && clockToMinutes(booking.startTime) > clockMinutesInZone(now, settings.timeZone))) {
      throw new HttpError(409, "A booking can be marked as a no-show only after its start time.");
    }
    const updated = await context.entities.Booking.update({ where: { id }, data: { status } });
    await audit(context, { action: "booking.noShow", entity: "Booking", entityId: id, summary: `No-show: ${booking.name}, ${booking.serviceName}, ${bookingKey} ${booking.startTime}` });
    return updated;
  }
  if (status === "CONFIRMED" && (booking.status === "CANCELLED" || booking.status === "NO_SHOW")) {
    // Re-confirming takes the slot back, so it needs the same locked capacity check as a new booking.
    const date = new Date(booking.bookingDay).toISOString().slice(0, 10);
    return withExclusiveLock(context, bookingLockKey(booking.serviceId, date), async (entities) => {
      await findSlot({ ...context, entities }, date, booking.startTime, booking.partySize, booking.serviceId, booking.units, 1, booking.durationMinutes);
      const updated = await entities.Booking.update({ where: { id }, data: { status } });
      await audit(context, { action: "booking.confirm", entity: "Booking", entityId: id, summary: `Re-confirmed booking: ${booking.name}, ${booking.serviceName}, ${date} ${booking.startTime}` }, entities);
      return updated;
    });
  }
  const updated = await context.entities.Booking.update({ where: { id }, data: { status } });
  if (status !== booking.status) {
    await audit(context, { action: status === "CANCELLED" ? "booking.cancel" : "booking.confirm", entity: "Booking", entityId: id, summary: `${status === "CANCELLED" ? "Cancelled" : "Confirmed"} booking: ${booking.name}, ${booking.serviceName}, ${dayLabel(booking.bookingDay)} ${booking.startTime}` });
  }
  return updated;
};

// Spam clean-up (S-04, T-09): cancel every upcoming, not-yet-arrived booking made with one phone number.
export const cancelBookingsByPhone = async (args: any, context: any) => {
  requireStaff(context);
  const phone = String(args?.phone ?? "").trim();
  if (!isValidPhone(phone)) throw new HttpError(400, "Enter the phone number used for the bookings.");
  const key = phoneKey(phone);
  const settings = await getSettings(context);
  const today = dayFromKey(dateKeyInZone(new Date(), settings.timeZone));
  const where = { phoneKey: key, status: "CONFIRMED", bookingDay: { gte: today }, visit: { is: null } };
  const bookings = await context.entities.Booking.findMany({ where, select: { id: true } });
  if (!bookings.length) return { cancelled: 0 };
  const result = await context.entities.Booking.updateMany({ where: { id: { in: bookings.map((booking: any) => booking.id) } }, data: { status: "CANCELLED" } });
  await audit(context, { action: "booking.cancel.bulk", entity: "Booking", entityId: null, summary: `Cancelled ${result.count} upcoming booking${result.count === 1 ? "" : "s"} for phone …${key.slice(-4)}`, details: { phoneKey: key, bookingIds: bookings.map((booking: any) => booking.id) } });
  return { cancelled: result.count };
};

// ---- Booking views (U11, F-11, T-13) ------------------------------------------------------------
const BOOKING_STATUSES = ["CONFIRMED", "CHECKED_IN", "COMPLETED", "CANCELLED", "NO_SHOW"];
const BOOKINGS_PAGE_SIZE = 25;
const MAX_RANGE_DAYS = 366;

// Staff search over any date range: name or phone search, status filter, 25 per page.
export const listBookings = async (args: any, context: any) => {
  requireStaff(context);
  const settings = await getSettings(context);
  const todayKey = dateKeyInZone(new Date(), settings.timeZone);
  const from = String(args?.from || todayKey);
  const to = String(args?.to || from);
  if (![from, to].every((key) => /^\d{4}-\d{2}-\d{2}$/.test(key) && !Number.isNaN(dayFromKey(key).getTime()))) throw new HttpError(400, "Choose valid dates.");
  if (to < from) throw new HttpError(400, "The end date must be on or after the start date.");
  if ((dayFromKey(to).getTime() - dayFromKey(from).getTime()) / 864e5 > MAX_RANGE_DAYS) throw new HttpError(400, "Choose a range of one year or less.");
  const status = String(args?.status ?? "all");
  if (status !== "all" && !BOOKING_STATUSES.includes(status)) throw new HttpError(400, "Choose a valid status.");
  const search = String(args?.search ?? "").trim().slice(0, 80);
  const page = Math.max(1, Math.min(1000, Math.floor(Number(args?.page) || 1)));

  const where: any = { bookingDay: { gte: dayFromKey(from), lte: dayFromKey(to) } };
  if (status !== "all") where.status = status;
  if (search) {
    const digits = search.replace(/\D/g, "");
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      ...(digits.length >= 3 ? [{ phoneKey: { contains: digits.slice(-10) } }] : []),
      ...(/^[0-9a-f]{4,8}$/i.test(search) ? [{ id: { startsWith: search.toLowerCase() } }] : []),
    ];
  }
  const [total, bookings] = await Promise.all([
    context.entities.Booking.count({ where }),
    context.entities.Booking.findMany({
      where,
      orderBy: [{ bookingDay: "asc" }, { startTime: "asc" }, { createdAt: "asc" }],
      skip: (page - 1) * BOOKINGS_PAGE_SIZE,
      take: BOOKINGS_PAGE_SIZE,
      include: { visit: true },
    }),
  ]);
  return {
    bookings: bookings.map((booking: any) => ({ ...booking, serviceRate: asNumber(booking.serviceRate), visit: booking.visit ?? null })),
    total,
    page,
    pageSize: BOOKINGS_PAGE_SIZE,
    from,
    to,
  };
};

// ---- Bill adjustments, payment method, receipts (T-19, F-08, F-09) ---------------------------------
const PAYMENT_METHODS = ["CASH", "CARD", "BKASH", "NAGAD", "OTHER"];
// Staff may discount up to this share of a bill; admins have no cap. Every discount needs a reason and is audited.
export const STAFF_MAX_DISCOUNT_SHARE = 0.25;

// Removes a snack line from a guest's open tab (wrong item, double tap).
export const removeSnackCharge = async (args: any, context: any) => {
  requireStaff(context);
  const orderId = String(args?.orderId ?? "");
  const order = await context.entities.SnackOrder.findUnique({ where: { id: orderId }, include: { visit: true } });
  if (!order) throw new HttpError(404, "That snack line no longer exists.");
  return withExclusiveLock(context, visitLockKey(order.visitId), async (entities) => {
    const visit = await entities.Visit.findUnique({ where: { id: order.visitId } });
    if (!visit || visit.checkOutAt) throw new HttpError(409, "The tab is already closed. Use a discount on the bill instead.");
    await entities.SnackOrder.delete({ where: { id: order.id } });
    await audit(context, { action: "visit.snack.void", entity: "Visit", entityId: visit.id, summary: `Removed ${order.quantity} × ${order.snackName} from ${visit.name}'s tab (${fmtMoney(asNumber(order.unitPrice) * order.quantity)})`, details: { orderId: order.id, snackItemId: order.snackItemId, quantity: order.quantity, unitPrice: asNumber(order.unitPrice) } }, entities);
    return { removed: order.id };
  });
};

// Sets (or clears, with amount 0) a discount on a checked-out, unpaid bill.
export const applyDiscount = async (args: any, context: any) => {
  const user = requireStaff(context);
  const visitId = String(args?.visitId ?? "");
  const amount = Math.round(Number(args?.amount) * 100) / 100;
  const reason = String(args?.reason ?? "").trim();
  if (!Number.isFinite(amount) || amount < 0) throw new HttpError(400, "Enter a discount amount of zero or more.");
  if (amount > 0 && (reason.length < 3 || reason.length > 200)) throw new HttpError(400, "Give a short reason for the discount (3–200 characters).");
  return withExclusiveLock(context, visitLockKey(visitId), async (entities) => {
    const visit = await entities.Visit.findUnique({ where: { id: visitId } });
    if (!visit || !visit.checkOutAt || visit.billTotal == null) throw new HttpError(400, "Check the guest out before adjusting the bill.");
    if (visit.payment === "PAID") throw new HttpError(409, "This bill is already paid.");
    const gross = asNumber(visit.serviceSubtotal) + asNumber(visit.snackSubtotal);
    if (amount > gross) throw new HttpError(400, "The discount can't be more than the bill.");
    if (user.role !== "ADMIN" && amount > gross * STAFF_MAX_DISCOUNT_SHARE) {
      throw new HttpError(403, `Staff can discount up to ${STAFF_MAX_DISCOUNT_SHARE * 100}% of a bill. Ask an admin for more.`);
    }
    const billTotal = Math.round((gross - amount) * 100) / 100;
    const updated = await entities.Visit.update({
      where: { id: visit.id },
      data: { discountAmount: amount || null, discountReason: amount ? reason : null, billTotal },
    });
    await audit(context, {
      action: amount ? "visit.discount" : "visit.discount.clear",
      entity: "Visit",
      entityId: visit.id,
      summary: amount ? `Discount ${fmtMoney(amount)} on ${visit.name}'s bill (${reason}); now ${fmtMoney(billTotal)}` : `Removed the discount on ${visit.name}'s bill; now ${fmtMoney(billTotal)}`,
      details: { gross, amount, reason, previousDiscount: asNumber(visit.discountAmount), billTotal },
    }, entities);
    return presentVisit(updated);
  });
};

// Everything a printed receipt needs for one checked-out visit.
export const getReceipt = async (args: any, context: any) => {
  requireStaff(context);
  const visit = await context.entities.Visit.findUnique({ where: { id: String(args?.visitId ?? "") }, include: { snackOrders: true } });
  if (!visit) throw new HttpError(404, "Receipt not found.");
  if (!visit.checkOutAt) throw new HttpError(409, "The guest is still on the floor. Check them out first.");
  const settings = await getSettings(context);
  return {
    cafe: { brandName: settings.brandName, address: settings.address, phone: settings.phone, currency: settings.currency, timeZone: settings.timeZone },
    visit: { ...presentVisit(visit), discountAmount: visit.discountAmount == null ? null : asNumber(visit.discountAmount), reference: visit.id.slice(0, 8).toUpperCase() },
  };
};

// ---- Customer self-service (T-20, F-05) ------------------------------------------------------------
// Customers may cancel their own booking until this many minutes before it starts.
export const SELF_CANCEL_CUTOFF_MINUTES = 60;

export const getMyBookings = async (_args: unknown, context: any) => {
  const user = requireUser(context);
  const settings = await getSettings(context);
  const todayKey = dateKeyInZone(new Date(), settings.timeZone);
  const bookings = await context.entities.Booking.findMany({
    where: { userId: user.id },
    orderBy: [{ bookingDay: "desc" }, { startTime: "desc" }],
    take: 50,
  });
  const nowMinutes = clockMinutesInZone(new Date(), settings.timeZone);
  return {
    timeZone: settings.timeZone,
    currency: settings.currency,
    phone: settings.phone,
    bookings: bookings.map((booking: any) => {
      const day = dayLabel(booking.bookingDay);
      const minutesUntil = (dayFromKey(day).getTime() - dayFromKey(todayKey).getTime()) / 60000 + clockToMinutes(booking.startTime) - nowMinutes;
      return {
        id: booking.id,
        reference: booking.id.slice(0, 8).toUpperCase(),
        serviceName: booking.serviceName,
        units: booking.units,
        partySize: booking.partySize,
        date: day,
        startTime: booking.startTime,
        durationMinutes: booking.durationMinutes,
        status: booking.status,
        upcoming: minutesUntil > 0,
        canCancel: booking.status === "CONFIRMED" && minutesUntil >= SELF_CANCEL_CUTOFF_MINUTES,
      };
    }),
  };
};

export const cancelMyBooking = async (args: any, context: any) => {
  const user = requireUser(context);
  const id = String(args?.bookingId ?? "");
  const booking = await context.entities.Booking.findUnique({ where: { id } });
  // Same answer for "not yours" and "doesn't exist", so booking ids can't be probed.
  if (!booking || booking.userId !== user.id) throw new HttpError(404, "Booking not found.");
  if (booking.status !== "CONFIRMED") throw new HttpError(409, "This booking can no longer be cancelled.");
  const settings = await getSettings(context);
  const now = new Date();
  const minutesUntil = (dayFromKey(dayLabel(booking.bookingDay)).getTime() - dayFromKey(dateKeyInZone(now, settings.timeZone)).getTime()) / 60000 + clockToMinutes(booking.startTime) - clockMinutesInZone(now, settings.timeZone);
  if (minutesUntil < SELF_CANCEL_CUTOFF_MINUTES) {
    throw new HttpError(409, `Bookings can be cancelled online until ${SELF_CANCEL_CUTOFF_MINUTES} minutes before they start. Please call the cafe.`);
  }
  const updated = await context.entities.Booking.update({ where: { id }, data: { status: "CANCELLED" } });
  await audit(context, { action: "booking.cancel.self", entity: "Booking", entityId: id, summary: `Customer cancelled: ${booking.name}, ${booking.serviceName}, ${dayLabel(booking.bookingDay)} ${booking.startTime}` });
  return { id: updated.id, status: updated.status };
};

// ---- Guest self-service by reference (T-21, F-06) ---------------------------------------------------
// A guest proves it's their booking with the 8-character reference AND the phone number used to book.
// Both endpoints are rate-limited per IP in middleware.ts, so the 32-bit reference can't be brute-forced.
async function findByReference(context: any, args: any) {
  const reference = String(args?.reference ?? "").trim().replace(/^ref\s*/i, "").toLowerCase();
  const phone = String(args?.phone ?? "").trim();
  if (!/^[0-9a-f]{8}$/.test(reference) || !isValidPhone(phone)) throw new HttpError(400, "Enter the 8-character reference and the phone number you booked with.");
  const matches = await context.entities.Booking.findMany({ where: { id: { startsWith: reference }, phoneKey: phoneKey(phone) }, take: 2 });
  if (matches.length !== 1) throw new HttpError(404, "We couldn't find a booking with that reference and phone number.");
  return matches[0];
}

function minutesUntilStart(booking: any, timeZone: string) {
  const now = new Date();
  return (dayFromKey(dayLabel(booking.bookingDay)).getTime() - dayFromKey(dateKeyInZone(now, timeZone)).getTime()) / 60000 + clockToMinutes(booking.startTime) - clockMinutesInZone(now, timeZone);
}

export const lookupBooking = async (args: any, context: any) => {
  const booking = await findByReference(context, args);
  const settings = await getSettings(context);
  const minutesUntil = minutesUntilStart(booking, settings.timeZone);
  return {
    reference: booking.id.slice(0, 8).toUpperCase(),
    name: booking.name,
    serviceName: booking.serviceName,
    units: booking.units,
    partySize: booking.partySize,
    date: dayLabel(booking.bookingDay),
    startTime: booking.startTime,
    status: booking.status,
    canCancel: booking.status === "CONFIRMED" && minutesUntil >= SELF_CANCEL_CUTOFF_MINUTES,
    cafePhone: settings.phone,
  };
};

export const cancelBookingByReference = async (args: any, context: any) => {
  const booking = await findByReference(context, args);
  if (booking.status !== "CONFIRMED") throw new HttpError(409, "This booking can no longer be cancelled.");
  const settings = await getSettings(context);
  if (minutesUntilStart(booking, settings.timeZone) < SELF_CANCEL_CUTOFF_MINUTES) {
    throw new HttpError(409, `Bookings can be cancelled online until ${SELF_CANCEL_CUTOFF_MINUTES} minutes before they start. Please call the cafe.`);
  }
  await context.entities.Booking.update({ where: { id: booking.id }, data: { status: "CANCELLED" } });
  await audit(context, { action: "booking.cancel.self", entity: "Booking", entityId: booking.id, summary: `Guest cancelled by reference: ${booking.name}, ${booking.serviceName}, ${dayLabel(booking.bookingDay)} ${booking.startTime}` });
  return { reference: booking.id.slice(0, 8).toUpperCase(), status: "CANCELLED" };
};

// ---- Reports and cash-up (T-22, F-12) -----------------------------------------------------------------
const REPORT_MAX_DAYS = 366;
const REPORT_MAX_ROWS = 10_000;

// Checked-out bills whose check-out falls on [from, to] in cafe time, with totals for the cash-up.
export const getReport = async (args: any, context: any) => {
  requireAdmin(context);
  const settings = await getSettings(context);
  const todayKey = dateKeyInZone(new Date(), settings.timeZone);
  const from = String(args?.from || todayKey);
  const to = String(args?.to || from);
  if (![from, to].every((key) => /^\d{4}-\d{2}-\d{2}$/.test(key) && !Number.isNaN(dayFromKey(key).getTime()))) throw new HttpError(400, "Choose valid dates.");
  if (to < from) throw new HttpError(400, "The end date must be on or after the start date.");
  if ((dayFromKey(to).getTime() - dayFromKey(from).getTime()) / 864e5 >= REPORT_MAX_DAYS) throw new HttpError(400, "Choose a range of one year or less.");
  // Query a day wider on both sides in UTC, then keep rows whose cafe-local check-out date is in range.
  const after = dayFromKey(from); after.setUTCDate(after.getUTCDate() - 1);
  const before = dayFromKey(to); before.setUTCDate(before.getUTCDate() + 2);
  const rows = await context.entities.Visit.findMany({
    where: { checkOutAt: { gte: after, lt: before } },
    orderBy: { checkOutAt: "asc" },
    include: { snackOrders: true },
    take: REPORT_MAX_ROWS + 1,
  });
  if (rows.length > REPORT_MAX_ROWS) throw new HttpError(400, "That range has too many bills to show at once. Choose a shorter range.");
  const visits = rows.map(presentVisit).filter((visit: any) => {
    const key = dateKeyInZone(new Date(visit.checkOutAt), settings.timeZone);
    return key >= from && key <= to;
  });

  const round = (value: number) => Math.round(value * 100) / 100;
  const sum = (list: any[], pick: (visit: any) => number) => round(list.reduce((total, visit) => total + pick(visit), 0));
  const paid = visits.filter((visit: any) => visit.payment === "PAID");
  const unpaid = visits.filter((visit: any) => visit.payment !== "PAID");
  const group = (key: (visit: any) => string) => {
    const map = new Map<string, any[]>();
    for (const visit of visits) map.set(key(visit), [...(map.get(key(visit)) ?? []), visit]);
    return [...map.entries()].map(([name, list]) => ({ name, bills: list.length, total: sum(list, (v) => v.billTotal ?? 0), paid: sum(list.filter((v) => v.payment === "PAID"), (v) => v.billTotal ?? 0) }));
  };

  return {
    from,
    to,
    currency: settings.currency,
    timeZone: settings.timeZone,
    totals: {
      bills: visits.length,
      gross: sum(visits, (v) => (v.serviceSubtotal ?? 0) + (v.snackSubtotal ?? 0)),
      discounts: sum(visits, (v) => v.discountAmount ?? 0),
      net: sum(visits, (v) => v.billTotal ?? 0),
      services: sum(visits, (v) => v.serviceSubtotal ?? 0),
      snacks: sum(visits, (v) => v.snackSubtotal ?? 0),
      collected: sum(paid, (v) => v.billTotal ?? 0),
      unpaid: sum(unpaid, (v) => v.billTotal ?? 0),
      unpaidBills: unpaid.length,
    },
    // Cash-up: what should be in the drawer and in each wallet, from bills marked paid in the range.
    byMethod: ["CASH", "CARD", "BKASH", "NAGAD", "OTHER"].map((method) => {
      const list = paid.filter((visit: any) => (visit.paymentMethod ?? "CASH") === method);
      return { method, bills: list.length, total: sum(list, (v) => v.billTotal ?? 0) };
    }),
    byService: group((visit) => visit.serviceName).sort((a, b) => b.total - a.total),
    byDay: group((visit) => dateKeyInZone(new Date(visit.checkOutAt), settings.timeZone)).sort((a, b) => a.name.localeCompare(b.name)),
    visits: visits.map((visit: any) => ({
      id: visit.id,
      reference: visit.id.slice(0, 8).toUpperCase(),
      checkOutAt: visit.checkOutAt,
      name: visit.name,
      serviceName: visit.serviceName,
      units: visit.units,
      billedMinutes: visit.billedMinutes ?? (visit.billedHours != null ? visit.billedHours * 60 : null),
      serviceSubtotal: visit.serviceSubtotal ?? 0,
      snackSubtotal: visit.snackSubtotal ?? 0,
      discountAmount: visit.discountAmount ?? 0,
      billTotal: visit.billTotal ?? 0,
      payment: visit.payment,
      paymentMethod: visit.paymentMethod,
    })),
  };
};

// ---- Closed dates (T-24, F-15) -------------------------------------------------------------------------
export const listClosedDays = async (_args: unknown, context: any) => {
  requireStaff(context);
  const settings = await getSettings(context);
  const today = dayFromKey(dateKeyInZone(new Date(), settings.timeZone));
  const days = await context.entities.ClosedDay.findMany({ where: { date: { gte: today } }, orderBy: { date: "asc" } });
  return days.map((day: any) => ({ date: dayLabel(day.date), note: day.note ?? "" }));
};

export const addClosedDay = async (args: any, context: any) => {
  requireAdmin(context);
  const date = String(args?.date ?? "");
  const note = String(args?.note ?? "").trim().slice(0, 80);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(dayFromKey(date).getTime())) throw new HttpError(400, "Choose a valid date.");
  const day = dayFromKey(date);
  await context.entities.ClosedDay.upsert({ where: { date: day }, create: { date: day, note: note || null }, update: { note: note || null } });
  // Existing bookings are kept: staff decide whether to call and cancel them.
  const affected = await context.entities.Booking.count({ where: { bookingDay: day, status: "CONFIRMED" } });
  await audit(context, { action: "settings.closedDay.add", entity: "CafeSettings", entityId: date, summary: `Closed ${date}${note ? ` (${note})` : ""}${affected ? `; ${affected} existing booking(s) on that day` : ""}` });
  return { date, note, affectedBookings: affected };
};

export const removeClosedDay = async (args: any, context: any) => {
  requireAdmin(context);
  const date = String(args?.date ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "Choose a valid date.");
  const removed = await context.entities.ClosedDay.deleteMany({ where: { date: dayFromKey(date) } });
  if (removed.count) await audit(context, { action: "settings.closedDay.remove", entity: "CafeSettings", entityId: date, summary: `Re-opened ${date} for bookings` });
  return { date, removed: removed.count };
};
