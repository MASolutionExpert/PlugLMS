'use strict';

// Test helper for the mock-Docker installer harness: encrypts
// NEW_SUPER_ADMIN_PASSWORD with the production credential helper so the
// rotation path can be exercised without a database.
const { encryptSecret } = require('../../prisma/admin-credentials');

const password = process.env.NEW_SUPER_ADMIN_PASSWORD;
if (!password) {
  console.error('NEW_SUPER_ADMIN_PASSWORD is not set');
  process.exit(1);
}

console.log(`ENCRYPTED=${encryptSecret(password)}`);
