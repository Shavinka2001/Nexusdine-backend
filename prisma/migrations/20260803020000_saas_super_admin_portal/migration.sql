-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'TRIAL');

-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "PlatformPaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MessageChannel" AS ENUM ('WHATSAPP', 'SMS');

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price_monthly" DECIMAL(12,2) NOT NULL,
    "price_yearly" DECIMAL(12,2) NOT NULL,
    "max_branches" INTEGER NOT NULL,
    "max_products" INTEGER NOT NULL,
    "max_users" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_payments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'LKR',
    "status" "PlatformPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "description" TEXT,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_usage_logs" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "channel" "MessageChannel" NOT NULL DEFAULT 'WHATSAPP',
    "meta" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_usage_logs_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN "status" "TenantStatus" NOT NULL DEFAULT 'TRIAL';
ALTER TABLE "tenants" ADD COLUMN "trial_ends_at" TIMESTAMP(3);
ALTER TABLE "tenants" ADD COLUMN "subscription_plan_id" TEXT;
ALTER TABLE "tenants" ADD COLUMN "billing_interval" "BillingInterval";

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_name_key" ON "subscription_plans"("name");

-- CreateIndex
CREATE INDEX "platform_payments_tenant_id_idx" ON "platform_payments"("tenant_id");

-- CreateIndex
CREATE INDEX "platform_payments_status_idx" ON "platform_payments"("status");

-- CreateIndex
CREATE INDEX "platform_payments_created_at_idx" ON "platform_payments"("created_at");

-- CreateIndex
CREATE INDEX "message_usage_logs_tenant_id_idx" ON "message_usage_logs"("tenant_id");

-- CreateIndex
CREATE INDEX "message_usage_logs_channel_idx" ON "message_usage_logs"("channel");

-- CreateIndex
CREATE INDEX "message_usage_logs_created_at_idx" ON "message_usage_logs"("created_at");

-- CreateIndex
CREATE INDEX "tenants_status_idx" ON "tenants"("status");

-- CreateIndex
CREATE INDEX "tenants_subscription_plan_id_idx" ON "tenants"("subscription_plan_id");

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_subscription_plan_id_fkey" FOREIGN KEY ("subscription_plan_id") REFERENCES "subscription_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_payments" ADD CONSTRAINT "platform_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_usage_logs" ADD CONSTRAINT "message_usage_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed default plans
INSERT INTO "subscription_plans" ("id", "name", "price_monthly", "price_yearly", "max_branches", "max_products", "max_users", "is_active", "created_at", "updated_at")
VALUES
  ('plan_starter', 'Starter', 4990.00, 49900.00, 1, 50, 5, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('plan_standard', 'Standard', 9990.00, 99900.00, 3, 200, 15, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('plan_premium', 'Premium', 19990.00, 199900.00, 10, 1000, 50, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- Backfill existing restaurants onto Starter trial (14 days from now)
UPDATE "tenants"
SET
  "status" = CASE WHEN "is_active" = false THEN 'SUSPENDED'::"TenantStatus" ELSE 'TRIAL'::"TenantStatus" END,
  "trial_ends_at" = CURRENT_TIMESTAMP + INTERVAL '14 days',
  "subscription_plan_id" = 'plan_starter'
WHERE "slug" <> 'nexusdine-platform';
