-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD', 'BKASH', 'NAGAD', 'OTHER');

-- AlterTable
ALTER TABLE "Visit" ADD COLUMN     "discountAmount" DECIMAL(10,2),
ADD COLUMN     "discountReason" TEXT,
ADD COLUMN     "paymentMethod" "PaymentMethod";
