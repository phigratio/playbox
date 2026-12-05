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
  role: async (data) => {
    const email = String((data as { email?: unknown }).email ?? "").trim().toLowerCase();
    if (adminEmails.has(email)) return "ADMIN";
    return staffEmails.has(email) ? "STAFF" : "CUSTOMER";
  },
});
