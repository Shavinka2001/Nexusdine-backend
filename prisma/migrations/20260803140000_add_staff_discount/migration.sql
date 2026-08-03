-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "discount_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "is_staff_discount" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "staff_recipient_id" TEXT;

-- CreateTable
CREATE TABLE "staff_discount_configs" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "staff_discount_percentage" DECIMAL(5,4) NOT NULL DEFAULT 0.50,
    "max_per_day" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_discount_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_discount_configs_tenant_id_key" ON "staff_discount_configs"("tenant_id");

-- CreateIndex
CREATE INDEX "orders_staff_recipient_id_idx" ON "orders"("staff_recipient_id");

-- CreateIndex
CREATE INDEX "orders_is_staff_discount_idx" ON "orders"("is_staff_discount");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_staff_recipient_id_fkey" FOREIGN KEY ("staff_recipient_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_discount_configs" ADD CONSTRAINT "staff_discount_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
