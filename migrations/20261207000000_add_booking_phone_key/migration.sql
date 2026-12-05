-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "phoneKey" TEXT;

-- CreateIndex
CREATE INDEX "Booking_phoneKey_bookingDay_idx" ON "Booking"("phoneKey", "bookingDay");

-- Backfill: digits only, last 10, matching phoneKey() in src/server/operations.ts.
UPDATE "Booking" SET "phoneKey" = right(regexp_replace("phone", '\D', '', 'g'), 10) WHERE "phoneKey" IS NULL;
