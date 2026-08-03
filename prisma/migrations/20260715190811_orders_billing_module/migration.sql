/*
  Warnings:

  - You are about to drop the column `line_total` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `subtotal` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `total` on the `orders` table. All the data in the column will be lost.
  - Added the required column `tenant_id` to the `orders` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD', 'QR');

-- AlterEnum
ALTER TYPE "TableStatus" ADD VALUE 'BILLING';

-- AlterTable
ALTER TABLE "order_items" DROP COLUMN "line_total",
ADD COLUMN     "total_price" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "orders" DROP COLUMN "subtotal",
DROP COLUMN "total",
ADD COLUMN     "completed_at" TIMESTAMP(3),
ADD COLUMN     "grand_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "payment_method" "PaymentMethod",
ADD COLUMN     "service_charge" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "sub_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tenant_id" TEXT NOT NULL;

-- CreateIndex
CREATE INDEX "orders_tenant_id_idx" ON "orders"("tenant_id");

-- CreateIndex
CREATE INDEX "orders_status_idx" ON "orders"("status");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
