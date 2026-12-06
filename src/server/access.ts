import { HttpError } from "wasp/server";

// Role checks shared by every operation. A deactivated account is treated as signed out, even if a
// session survived (sessions are deleted on deactivation, but this check does not rely on that).
export function requireUser(context: any) {
  if (!context.user || context.user.disabled) throw new HttpError(401, "Please sign in.");
  return context.user;
}

export function requireStaff(context: any) {
  if (!context.user || context.user.disabled || !["ADMIN", "STAFF"].includes(context.user.role)) {
    throw new HttpError(403, "Staff access is required.");
  }
  return context.user;
}

export function requireAdmin(context: any) {
  if (!context.user || context.user.disabled || context.user.role !== "ADMIN") {
    throw new HttpError(403, "Admin access is required.");
  }
  return context.user;
}
