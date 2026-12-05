// Prisma 7 configuration — required for migrate/introspect/generate.
// Prisma 7 no longer reads DATABASE_URL from schema.prisma datasource block;
// it must be declared here instead.
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    seed: 'node prisma/seed.js',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
