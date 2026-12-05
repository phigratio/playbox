import { prisma } from "wasp/server";
import { usesRealDb } from "./db";

export type AuditEntry = {
  action: string; // dotted, e.g. "booking.cancel", "visit.paid", "user.role"
  entity: string; // "Booking", "Visit", "CafeSettings", "CafeService", "SnackItem", "User", "Auth"
  entityId?: string | null;
  summary: string; // one human-readable line for the Activity tab
  details?: Record<string, unknown>;
};

// Records who did what (S-07, F-04). Pass the transaction-bound entities from withExclusiveLock so the
// audit row commits or rolls back together with the change it describes.
export async function audit(context: any, entry: AuditEntry, entities: any = context.entities) {
  const delegate = entities?.AuditLog ?? (usesRealDb(context) ? prisma.auditLog : null);
  if (!delegate) return; // unit-test stubs without an audit table
  await delegate.create({
    data: {
      actorId: context.user?.id ?? null,
      actorEmail: context.user?.email ?? context.user?.identities?.email?.id ?? null,
      actorRole: context.user?.role ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      summary: entry.summary.slice(0, 300),
      details: entry.details === undefined ? undefined : JSON.parse(JSON.stringify(entry.details)),
    },
  });
}

// Field-by-field differences between two records, for "what changed" in settings and price edits.
export function changedFields(before: Record<string, any> | null | undefined, after: Record<string, any>) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, value] of Object.entries(after)) {
    const previous = before?.[key];
    const normalise = (v: unknown) => (v != null && typeof v === "object" && "toNumber" in (v as any) ? (v as any).toNumber() : v);
    if (String(normalise(previous)) !== String(normalise(value))) changes[key] = { from: normalise(previous) ?? null, to: normalise(value) };
  }
  return changes;
}
