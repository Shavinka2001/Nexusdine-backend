/**
 * NexusDine Prisma seed — initializes the first platform SUPER_ADMIN safely.
 *
 * Run: npx prisma db seed
 */
import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const SUPER_ADMIN_EMAIL = 'admin@nexusdine.com';
const SUPER_ADMIN_PASSWORD = 'Admin@NexusDine2026';
const BCRYPT_ROUNDS = 10;

async function main() {
  const email = SUPER_ADMIN_EMAIL.trim().toLowerCase();

  const existing = await prisma.user.findFirst({
    where: { email },
  });

  if (existing) {
    console.log(
      `SUPER_ADMIN already exists (${email}) — skipping create (id=${existing.id}).`,
    );
    return;
  }

  const passwordHash = await bcrypt.hash(SUPER_ADMIN_PASSWORD, BCRYPT_ROUNDS);

  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      firstName: 'SaaS',
      lastName: 'Super Admin',
      role: UserRole.SUPER_ADMIN,
      tenantId: null,
      branchId: null,
      isActive: true,
    },
  });

  await prisma.globalSetting.upsert({
    where: { id: 'default' },
    create: { id: 'default' },
    update: {},
  });

  console.log('Created platform SUPER_ADMIN:');
  console.log(`  id:    ${user.id}`);
  console.log(`  name:  SaaS Super Admin`);
  console.log(`  email: ${email}`);
  console.log(`  role:  SUPER_ADMIN`);
  console.log('  tenantId / branchId: null (platform-scoped)');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
