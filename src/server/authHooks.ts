import { HttpError } from "wasp/server";
import type { OnAfterLoginHook, OnBeforeLoginHook } from "wasp/server/auth";

// Runs after Wasp has verified the password, so this message never tells a stranger anything.
export const onBeforeLogin: OnBeforeLoginHook = async ({ user }) => {
  if ((user as { disabled?: boolean }).disabled) {
    throw new HttpError(403, "This account has been deactivated. Ask the cafe owner to reactivate it.");
  }
};

// Staff and admin sign-ins go into the audit log; customer sign-ins don't.
export const onAfterLogin: OnAfterLoginHook = async ({ user, providerId, prisma }) => {
  if (user.role !== "ADMIN" && user.role !== "STAFF") return;
  await prisma.auditLog.create({
    data: { actorId: user.id, actorEmail: providerId.providerUserId, actorRole: user.role, action: "auth.login", entity: "User", entityId: user.id, summary: `${providerId.providerUserId} signed in` },
  });
};
