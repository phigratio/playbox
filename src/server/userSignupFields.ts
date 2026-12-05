import { defineUserSignupFields } from "wasp/auth/providers/types";

const adminEmails = new Set(
  (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
);
const staffEmails = new Set(
  (process.env.STAFF_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
);

export const getEmailUserFields = defineUserSignupFields({
  // Keep the address on User too, so the admin Team tab can list accounts.
  email: async (data) => String((data as { email?: unknown }).email ?? "").trim().toLowerCase() || undefined,
  role: async (data) => {
    const email = String((data as { email?: unknown }).email ?? "").trim().toLowerCase();
    if (adminEmails.has(email)) return "ADMIN";
    return staffEmails.has(email) ? "STAFF" : "CUSTOMER";
  },
});
