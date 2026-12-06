// Shared formatting helpers for the staff console (split out of AdminDashboard.tsx, T-25 / U16).

export const todayKey = (timeZone = "Asia/Dhaka") => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
};

export const bookingDayKey = (value: Date | string) => {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
};

export const bookingDayLabel = (value: Date | string) => {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" }).format(date);
};

// "18:40" for today, "3 Dec 18:40" for older bills, so stale unpaid bills stand out.
export const billedAtLabel = (value: Date | string, timeZone = "Asia/Dhaka") => {
  const date = value instanceof Date ? value : new Date(value);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  const sameDay = new Intl.DateTimeFormat("en-CA", { timeZone }).format(date) === todayKey(timeZone);
  return sameDay ? time : `${new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(date)} ${time}`;
};

// Same rule as billableMinutes() on the server (T-15): grace on the overrun, then whole increments.
export const billableMinutes = (elapsed: number, grace = 0, increment = 60) => Math.max(1, Math.ceil(Math.max(0, elapsed - grace) / increment)) * increment;
export const durationLabel = (minutes: number) => (minutes % 60 ? `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} hr ` : ""}${minutes % 60} min` : `${minutes / 60} hr`);

export const money = (amount: number, currency = "BDT") => new Intl.NumberFormat("en-BD", {
  style: "currency",
  currency,
  maximumFractionDigits: 0,
}).format(amount);
