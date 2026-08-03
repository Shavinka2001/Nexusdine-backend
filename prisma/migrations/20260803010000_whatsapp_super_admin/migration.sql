-- CreateEnum
CREATE TYPE "WhatsAppMode" AS ENUM ('SHARED', 'CUSTOM');

-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'SUPER_ADMIN';

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN "whatsapp_mode" "WhatsAppMode" NOT NULL DEFAULT 'SHARED';
ALTER TABLE "tenants" ADD COLUMN "whatsapp_credits" INTEGER NOT NULL DEFAULT 100;

-- CreateIndex
CREATE INDEX "tenants_whatsapp_mode_idx" ON "tenants"("whatsapp_mode");

-- CreateTable
CREATE TABLE "global_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "global_whatsapp_sid" TEXT,
    "global_whatsapp_token" TEXT,
    "global_whatsapp_phone" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "global_settings_pkey" PRIMARY KEY ("id")
);

-- Seed singleton row
INSERT INTO "global_settings" ("id", "updated_at", "created_at")
VALUES ('default', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
