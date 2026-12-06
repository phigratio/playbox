import { prisma } from "wasp/server";

// Prisma delegate names for the entities an operation may receive.
const ENTITY_DELEGATES: Record<string, string> = {
  CafeSettings: "cafeSettings",
  CafeService: "cafeService",
  Booking: "booking",
  Visit: "visit",
  SnackItem: "snackItem",
  SnackOrder: "snackOrder",
  User: "user",
  AuditLog: "auditLog",
  ClosedDay: "closedDay",
};

// True when the operation received Wasp's real Prisma delegates (as opposed to unit-test stubs).
export function usesRealDb(context: any) {
  return Object.entries(context.entities ?? {}).some(([name, delegate]) => Boolean(delegate) && name in ENTITY_DELEGATES && delegate === (prisma as any)[ENTITY_DELEGATES[name]]);
}

// In-process fallback, used only when the entities are not the real Prisma client (unit tests and probes).
const localLocks = new Map<string, Promise<void>>();
async function withLocalLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = localLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = previous.then(() => new Promise<void>((resolve) => { release = resolve; }));
  localLocks.set(key, current);
  await previous;
  try {
    return await work();
  } finally {
    release();
    if (localLocks.get(key) === current) localLocks.delete(key);
  }
}

// Runs `work` while holding an exclusive lock on `key`. In production that is a Postgres
// transaction-scoped advisory lock, so two requests can never both pass a capacity check and then
// both insert (QA probe Q10). `work` receives entity delegates bound to the transaction.
// Several keys may be given; they are always taken in sorted order so two callers can't deadlock.
export async function withExclusiveLock<T>(context: any, key: string | string[], work: (entities: any) => Promise<T>): Promise<T> {
  const keys = [...new Set(Array.isArray(key) ? key : [key])].sort();
  if (!usesRealDb(context)) {
    const run = (index: number): Promise<T> => (index === keys.length ? work(context.entities) : withLocalLock(keys[index], () => run(index + 1)));
    return run(0);
  }
  return prisma.$transaction(async (tx: any) => {
    for (const lockKey of keys) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
    const entities = Object.fromEntries(Object.keys(context.entities).map((name) => [name, tx[ENTITY_DELEGATES[name]] ?? context.entities[name]]));
    return work(entities);
  }, { maxWait: 10_000, timeout: 15_000 });
}
