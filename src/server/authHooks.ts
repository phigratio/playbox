import { HttpError } from "wasp/server";
import type { OnBeforeLoginHook } from "wasp/server/auth";

// Runs after Wasp has verified the password, so this message never tells a stranger anything.
export const onBeforeLogin: OnBeforeLoginHook = async ({ user }) => {
  if ((user as { disabled?: boolean }).disabled) {
    throw new HttpError(403, "This account has been deactivated. Ask the cafe owner to reactivate it.");
  }
};
