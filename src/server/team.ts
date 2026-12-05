import { randomBytes } from "node:crypto";
import { HttpError, prisma } from "wasp/server";
import {
  createProviderId,
  createUser,
  findAuthIdentity,
  getProviderDataWithPassword,
  sanitizeAndSerializeProviderData,
  updateAuthIdentityProviderData,
} from "wasp/server/auth";
// Wasp 0.20 marks verifyPassword as private API; re-check this import when upgrading Wasp (T-08).
import { verifyPassword } from "wasp/auth/password";
import { requireAdmin, requireUser } from "./access";
import { audit } from "./audit";

const ROLES = ["ADMIN", "STAFF", "CUSTOMER"] as const;
type Role = (typeof ROLES)[number];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;

// Readable one-time password: 20 URL-safe characters with at least one digit (Wasp requires a number).
function temporaryPassword() {
  const value = randomBytes(15).toString("base64url");
  return /\d/.test(value) ? value : `${value.slice(0, -1)}7`;
}

function checkNewPassword(password: string) {
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    throw new HttpError(400, `Use a password of ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`);
  }
  if (!/\d/.test(password) || !/[A-Za-z]/.test(password)) throw new HttpError(400, "Use at least one letter and one number.");
}

async function emailIdentityFor(userId: string) {
  const identity = await prisma.authIdentity.findFirst({ where: { providerName: "email", auth: { userId } } });
  if (!identity) throw new HttpError(404, "This account has no email sign-in.");
  return identity;
}

// Ends every session of the user, signing them out on all devices.
const endSessions = (userId: string) => prisma.session.deleteMany({ where: { auth: { userId } } });

async function loadTarget(context: any, userId: unknown) {
  const id = String(userId ?? "");
  const user = await context.entities.User.findUnique({ where: { id } });
  if (!user) throw new HttpError(404, "User not found.");
  return user;
}

// The owner must never be able to lock everyone out: there is always at least one active admin.
async function ensureAnotherActiveAdmin(context: any, target: any) {
  if (target.role !== "ADMIN" || target.disabled) return;
  const activeAdmins = await context.entities.User.count({ where: { role: "ADMIN", disabled: false } });
  if (activeAdmins <= 1) throw new HttpError(409, "Keep at least one active admin. Promote someone else first.");
}

function refuseSelf(context: any, target: any, what: string) {
  if (target.id === context.user.id) throw new HttpError(409, `You can't ${what} your own account.`);
}

export const listTeam = async (_args: unknown, context: any) => {
  requireAdmin(context);
  const users = await context.entities.User.findMany({ orderBy: [{ role: "asc" }, { createdAt: "asc" }] });
  return users.map((user: any) => ({
    id: user.id,
    email: user.email,
    role: user.role,
    disabled: user.disabled,
    disabledAt: user.disabledAt,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
    isSelf: user.id === context.user.id,
  }));
};

export const setUserRole = async (args: any, context: any) => {
  requireAdmin(context);
  const role = String(args?.role ?? "") as Role;
  if (!ROLES.includes(role)) throw new HttpError(400, "Choose admin, staff, or customer.");
  const target = await loadTarget(context, args?.userId);
  refuseSelf(context, target, "change the role of");
  if (target.role === role) return { id: target.id, role };
  if (role !== "ADMIN") await ensureAnotherActiveAdmin(context, target);
  const updated = await context.entities.User.update({ where: { id: target.id }, data: { role } });
  await audit(context, { action: "user.role", entity: "User", entityId: target.id, summary: `Changed ${target.email ?? target.id} from ${target.role.toLowerCase()} to ${role.toLowerCase()}`, details: { from: target.role, to: role } });
  return { id: updated.id, role: updated.role };
};

export const setUserDisabled = async (args: any, context: any) => {
  requireAdmin(context);
  const disabled = Boolean(args?.disabled);
  const target = await loadTarget(context, args?.userId);
  refuseSelf(context, target, "deactivate or reactivate");
  if (disabled) await ensureAnotherActiveAdmin(context, target);
  const updated = await context.entities.User.update({
    where: { id: target.id },
    data: { disabled, disabledAt: disabled ? new Date() : null },
  });
  if (disabled) await endSessions(target.id);
  if (disabled !== target.disabled) {
    await audit(context, { action: disabled ? "user.disable" : "user.enable", entity: "User", entityId: target.id, summary: `${disabled ? "Deactivated" : "Reactivated"} ${target.email ?? target.id}` });
  }
  return { id: updated.id, disabled: updated.disabled };
};

// Sets a new random password, shown once to the admin, and signs the user out everywhere.
export const resetUserPassword = async (args: any, context: any) => {
  requireAdmin(context);
  const target = await loadTarget(context, args?.userId);
  refuseSelf(context, target, "reset the password of (use Change password instead)");
  const identity = await emailIdentityFor(target.id);
  const password = temporaryPassword();
  const providerId = createProviderId("email", identity.providerUserId);
  const existing = getProviderDataWithPassword<"email">(identity.providerData);
  await updateAuthIdentityProviderData<"email">(providerId, existing, { hashedPassword: password, isEmailVerified: true });
  await context.entities.User.update({ where: { id: target.id }, data: { mustChangePassword: true } });
  await endSessions(target.id);
  // A reset is also how the owner unlocks an account locked by failed sign-ins (T-06).
  await prisma.loginThrottle.deleteMany({ where: { email: identity.providerUserId } });
  // The password itself is never logged.
  await audit(context, { action: "user.passwordReset", entity: "User", entityId: target.id, summary: `Reset the password for ${identity.providerUserId}` });
  return { email: identity.providerUserId, temporaryPassword: password };
};

// Lets the owner add staff without working email: SMTP is not configured in production (S-10).
export const createTeamMember = async (args: any, context: any) => {
  requireAdmin(context);
  const email = String(args?.email ?? "").trim().toLowerCase();
  const role = String(args?.role ?? "STAFF") as Role;
  if (!EMAIL_PATTERN.test(email) || email.length > 254) throw new HttpError(400, "Enter a valid email address.");
  if (!ROLES.includes(role)) throw new HttpError(400, "Choose admin, staff, or customer.");
  const providerId = createProviderId("email", email);
  if (await findAuthIdentity(providerId)) throw new HttpError(409, "An account with this email already exists.");
  const password = temporaryPassword();
  const providerData = await sanitizeAndSerializeProviderData<"email">({
    hashedPassword: password,
    isEmailVerified: true,
    emailVerificationSentAt: null,
    passwordResetSentAt: null,
  });
  const user = await createUser(providerId, providerData, { email, role, mustChangePassword: true } as any);
  await audit(context, { action: "user.create", entity: "User", entityId: user.id, summary: `Created ${role.toLowerCase()} account ${email}` });
  return { id: user.id, email, role, temporaryPassword: password };
};

export const changeOwnPassword = async (args: any, context: any) => {
  const user = requireUser(context);
  const currentPassword = String(args?.currentPassword ?? "");
  const newPassword = String(args?.newPassword ?? "");
  checkNewPassword(newPassword);
  if (newPassword === currentPassword) throw new HttpError(400, "Choose a password you have not just used.");
  const identity = await emailIdentityFor(user.id);
  const existing = getProviderDataWithPassword<"email">(identity.providerData);
  try {
    await verifyPassword(existing.hashedPassword, currentPassword);
  } catch {
    throw new HttpError(400, "Your current password is incorrect.");
  }
  await updateAuthIdentityProviderData<"email">(createProviderId("email", identity.providerUserId), existing, { hashedPassword: newPassword });
  await context.entities.User.update({ where: { id: user.id }, data: { mustChangePassword: false } });
  await audit(context, { action: "user.passwordChange", entity: "User", entityId: user.id, summary: `${identity.providerUserId} changed their password` });
  // Sign out every device, including this one; the client sends the user back to the sign-in page.
  await endSessions(user.id);
  return { ok: true };
};

const AUDIT_CATEGORIES: Record<string, string[]> = {
  bookings: ["booking."],
  floor: ["visit."],
  menu: ["service.", "snack."],
  settings: ["settings."],
  team: ["user.", "auth."],
};

// Newest first, 50 at a time; pass the last row's id as `cursor` to load older entries.
export const listAuditLog = async (args: any, context: any) => {
  requireAdmin(context);
  const category = String(args?.category ?? "all");
  const take = Math.min(100, Math.max(1, Number(args?.take ?? 50) || 50));
  const prefixes = AUDIT_CATEGORIES[category];
  const where = prefixes ? { OR: prefixes.map((prefix) => ({ action: { startsWith: prefix } })) } : {};
  const cursor = args?.cursor ? { cursor: { id: String(args.cursor) }, skip: 1 } : {};
  const rows = await context.entities.AuditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: take + 1, ...cursor });
  return { entries: rows.slice(0, take), hasMore: rows.length > take };
};
