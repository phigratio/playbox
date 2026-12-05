-- AlterTable
ALTER TABLE "User" ADD COLUMN     "disabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "disabledAt" TIMESTAMP(3),
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

-- Backfill User.email for accounts created through the signup form, which only stored the address
-- on the auth identity. The admin Team tab lists users by this column.
UPDATE "User" AS u
SET "email" = ai."providerUserId"
FROM "Auth" AS a
JOIN "AuthIdentity" AS ai ON ai."authId" = a."id" AND ai."providerName" = 'email'
WHERE a."userId" = u."id" AND u."email" IS NULL;
