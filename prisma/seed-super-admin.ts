/**
 * Creates (or updates) the platform SUPER_ADMIN user.
 *
 * Usage:
 *   SUPER_ADMIN_EMAIL=admin@nexusdine.com SUPER_ADMIN_PASSWORD=ChangeMe123! npx ts-node prisma/seed-super-admin.ts
 */
import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  const email = (
    process.env.SUPER_ADMIN_EMAIL || 'superadmin@nexusdine.com'
  )
    .trim()
    .toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD || 'SuperAdmin123!';
  const passwordHash = await bcrypt.hash(password, 12);

  const tenant = await prisma.tenant.upsert({
    where: { slug: 'nexusdine-platform' },
    create: {
      name: 'NexusDine Platform',
      slug: 'nexusdine-platform',
      whatsappMode: 'SHARED',
      whatsappCredits: 0,
      settings: { platform: true },
    },
    update: { name: 'NexusDine Platform' },
  });

  await prisma.globalSetting.upsert({
    where: { id: 'default' },
    create: { id: 'default' },
    update: {},
  });

  const existing = await prisma.user.findFirst({
    where: { email, tenantId: tenant.id },
  });

  if (existing) {
    await prisma.user.update({
      where: { id: existing.id },
      data: {
        role: UserRole.SUPER_ADMIN,
        passwordHash,
        isActive: true,
        firstName: 'Super',
        lastName: 'Admin',
      },
    });
    console.log(`Updated SUPER_ADMIN: ${email}`);
  } else {
    await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email,
        passwordHash,
        firstName: 'Super',
        lastName: 'Admin',
        role: UserRole.SUPER_ADMIN,
      },
    });
    console.log(`Created SUPER_ADMIN: ${email}`);
  }

  console.log(`Password: ${password}`);
  console.log('Login at /login then open /dashboard/super-admin');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
