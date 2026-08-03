-- AlterTable: allow platform SUPER_ADMIN without a restaurant tenant
ALTER TABLE "users" ALTER COLUMN "tenant_id" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "users_email_idx" ON "users"("email");

-- Enforce a single platform-level account per email (tenant_id IS NULL)
CREATE UNIQUE INDEX "users_platform_email_key" ON "users"("email") WHERE "tenant_id" IS NULL;
