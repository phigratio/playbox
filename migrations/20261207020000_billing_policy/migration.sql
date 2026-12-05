-- AlterTable
ALTER TABLE "CafeSettings" ADD COLUMN     "billingGraceMinutes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "billingIncrementMinutes" INTEGER NOT NULL DEFAULT 60;

-- AlterTable
ALTER TABLE "Visit" ADD COLUMN     "billedMinutes" INTEGER;

-- Backfill: existing bills were whole hours.
UPDATE "Visit" SET "billedMinutes" = "billedHours" * 60 WHERE "billedHours" IS NOT NULL AND "billedMinutes" IS NULL;
