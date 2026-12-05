-- AlterEnum
ALTER TYPE "BookingStatus" ADD VALUE 'NO_SHOW';

-- AlterTable
ALTER TABLE "CafeSettings" ADD COLUMN     "checkInEarlyMinutes" INTEGER NOT NULL DEFAULT 30;
