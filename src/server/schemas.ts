import { z } from "zod";
import { HttpError } from "wasp/server";

// Shape and type checks for the public (unauthenticated) operations (T-16, U15). They run before the
// existing business rules, so a value of the wrong type (an object instead of a name, a string party size)
// is rejected up front instead of being coerced with String()/Number().
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date.");
const id = z.string().min(1).max(64);
const count = z.number().int().min(1).max(500);

export const slotQuerySchema = z.object({
  date: dateKey,
  partySize: count.optional(),
  serviceId: id.optional(),
  units: z.number().min(1).max(500).optional(), // fractions are rejected with a specific message later
  sessions: z.number().int().min(1).max(3).optional(),
});

export const bookingInputSchema = z.object({
  name: z.string().max(200),
  phone: z.string().max(100),
  date: dateKey,
  startTime: z.string().max(10),
  partySize: count,
  serviceId: id.optional(),
  units: count.optional(),
  sessions: z.number().int().min(1).max(3).optional(),
  notes: z.string().max(5000).nullish(),
  turnstileToken: z.string().max(2048).optional(),
});

export type SlotQuery = z.infer<typeof slotQuerySchema>;
export type BookingInput = z.infer<typeof bookingInputSchema>;

export function parseInput<T extends z.ZodType>(schema: T, args: unknown): z.infer<T> {
  const result = schema.safeParse(args ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".") || "input";
    throw new HttpError(400, issue?.message && !issue.message.startsWith("Invalid") && !issue.message.startsWith("Too") && !issue.message.startsWith("Expected") ? issue.message : `Check the ${field} field.`);
  }
  return result.data;
}
