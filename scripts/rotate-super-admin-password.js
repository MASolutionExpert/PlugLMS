// PlugLMS — super-admin password rotation helper
//
// Runs inside the tools image (the one that carries the Prisma CLI and the
// schema). Two modes:
//
//   --encrypt-only  reads NEW_SUPER_ADMIN_PASSWORD, prints the encrypted
//                   payload and touches nothing in the database. The installer
//                   uses it to convert a plain `.env` into an encrypted one.
//   --apply         does the same and additionally replaces the stored bcrypt
//                   hash of the existing super admin.
//
// The new password is never written to a file by this script: it is read from
// the environment and only the encrypted payload is printed (the installer
// stores that payload in `.env`).
//
// Output: a single line `ENCRYPTED=<payload>` on stdout.
'use strict';

const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const bcrypt = require('bcryptjs');
const { encryptSecret } = require('../prisma/admin-credentials');

const APPLY = process.argv.includes('--apply');
const ENCRYPT_ONLY = process.argv.includes('--encrypt-only') || !APPLY;

function readNewPassword() {
  const value = process.env.NEW_SUPER_ADMIN_PASSWORD || '';
  if (value.length === 0) {
    throw new Error('NEW_SUPER_ADMIN_PASSWORD is not set; the rotation cannot continue.');
  }
  if (value.length < 12) {
    throw new Error('The new super-admin password must be at least 12 characters long.');
  }
  return value;
}

async function applyToDatabase(password) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set; the password cannot be applied.');
  }
  const adapter = new PrismaPg({ connectionString });
  const prisma = new PrismaClient({ adapter });
  try {
    const superAdmin = await prisma.user.findFirst({
      where: { roles: { some: { role: { name: 'SUPER_ADMIN' } } } },
    });
    if (!superAdmin) {
      throw new Error('No super admin exists yet; the password cannot be rotated. Run the seed first.');
    }
    const passwordHash = await bcrypt.hash(password, 10);
    await prisma.user.update({ where: { id: superAdmin.id }, data: { password: passwordHash } });
    console.error(`[rotate] The password of the super admin (id: ${superAdmin.id}) was replaced.`);
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  const password = readNewPassword();
  const payload = encryptSecret(password);
  if (!ENCRYPT_ONLY) {
    await applyToDatabase(password);
  }
  console.log(`ENCRYPTED=${payload}`);
}

main().catch((error) => {
  console.error('[rotate] Error:', error.message);
  process.exit(1);
});
