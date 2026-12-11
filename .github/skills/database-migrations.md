# Skill: database-migrations

**Scope:** every change to the Prisma schema, a migration, seed data, or any DB-touching query in
`prisma/` or `lib/`. PostgreSQL + Prisma only (project charter, section 2).

Read this skill in full before touching the database layer. It exists because the database is the
highest-risk, hardest-to-reverse part of the system. The charter rules for this are in
`PROJECT_RULES.md` section 7; this skill is the operational playbook that implements them. The
repo-wide Definition of Done is in section 6 of the charter.

## Golden rules (never break)

1. `prisma/schema.prisma` is the single source of truth. No hand-applied SQL. No direct DB edits.
2. Migrations are append-only history. **Never** edit, delete, or renumber an already-applied
   migration. Corrections are new forward migrations.
3. Timestamps of migration folders are a sort key: new > all existing, ≈ now. No future dates, no
   reuse. A future-dated folder breaks ordering on the server.
4. Prefer additive over destructive. Drops/narrowing need owner approval and a forward plan.
5. Seeds are idempotent and contain data only — never schema creation.

## Recipe: adding/changing the schema

```bash
# 1. Edit prisma/schema.prisma
# 2. Regenerate the client so TS sees the new types
npm run db:generate
# 3. Create a migration against a local/dev Postgres (needs DATABASE_URL)
npm run db:migrate -- --name <short_snake_case_change>
# 4. READ the generated migration.sql. Confirm it matches intent and has no surprise DROPs.
# 5. Build + typecheck
npm run build
```

Then verify on a **clean** database before release (see Verification below).

## Migration SQL hygiene

- The first (init) migration may use `CREATE TABLE IF NOT EXISTS` because it must tolerate a
  pre-existing partial DB.
- **All later migrations must NOT** use `IF NOT EXISTS` / `IF EXISTS`. A later migration must fail
  loudly if its expected starting state is missing — silently skipping hides real drift.
- One logical change per migration. Small, reviewable diffs.
- Keep the SQL and the `schema.prisma` model perfectly in sync: every `@@unique`, `@@index`,
  `@@id`, `@map` and default in the schema must be reflected in the SQL, and vice versa.

## Relations & integrity (common failure)

- Every `@relation` must have `fields` that are real, constrained columns.
- Prisma requires FK target columns to be `@unique`. A relation whose `fields`/`references`
  cardinality does not match (e.g. `fields: [phone]` pointing at a non-unique column) breaks
  `prisma generate` with a cardinality error. Fix immediately.
- Choose `onDelete` deliberately (`Cascade` / `SetNull` / `Restrict`) and note the intent with a
  short English comment.

## Two-phase migrations (expand → backfill → contract)

Any change that narrows or removes something (drop a column, tighten a type, remove a value)
ships in **two releases**, never in one:

1. **Expand (this release):** ship only the additive part — the new column/table/index — plus
   an idempotent backfill for existing rows (in the migration or the seed). Old data stays
   readable; the old code path keeps working.
2. **Backfill:** fill existing rows idempotently (second run must be a no-op). Never
   backfill by hand on the server.
3. **Contract (a later release, after the owner confirms):** drop the old column/constraint
   only once no code path reads it anymore. A `DROP` never rides along with the change that
   made it unnecessary.

Example: `examTimeLimitSeconds` was removed this way — one migration added the replacement,
the drop (`DROP COLUMN`) landed in a later release.

## Destructive-change ladder

- **Add** column/table/index → generally safe; make new columns nullable or defaulted.
- **Rename** → two releases: (1) add new column, backfill idempotently, dual-write; (2) drop old
  column after owner confirms. Never rename-and-drop in one migration.
- **Drop / narrow type** → owner approval + a migration that preserves data. If data cannot be
  preserved, say so explicitly in the release body and the `CHANGELOG.md` entry.

## Indexes & constraints

- Index every FK; index hot-path `WHERE` / `ORDER BY` / `JOIN` columns.
- Unique constraints for natural keys (`phone`, `username`, `email`, setting `key`).
- Composite unique/index declared in both `schema.prisma` and the SQL.

## Seeding

- `upsert` on natural keys; never blind `create`. Second run must be a no-op.
- If a migration adds a table needing default rows, the **seed** provides them, not the migration.
- Never create tables in the seed.

## Container startup contract

The migrations and the seed run in a **separate one-shot tools container**
(`prisma migrate deploy` → `node prisma/seed.js`), failing fast on the first non-zero exit. The
application container starts only after that job finished successfully
(`service_completed_successfully`); the application image never migrates the database. Any failure
aborts boot rather than serving a broken instance. Do not weaken this.

## Verification (do this before any release that changes schema)

Validate on **real PostgreSQL**, not by eyeballing SQL:

- Easiest locally (no Docker needed): the `embedded-postgres` npm package on a throwaway port.
- Or a Docker Postgres container.
- Steps:
  1. `prisma migrate deploy` against the fresh DB → must succeed from zero.
  2. Run the seed twice → second run must be a no-op with no errors.
  3. `prisma migrate deploy` again → must report no pending migrations.
  4. `prisma migrate diff --from-url <fresh-db> --to-schema-datamodel prisma/schema.prisma` → empty
     diff (schema ↔ migration parity, charter 7.5).

## Definition of done for a DB change

- `schema.prisma` updated; migration SQL reviewed; client regenerated; build + typecheck green.
- Verified on a clean PostgreSQL (migrate from zero + idempotent seed + empty schema diff).
- Migration ordering correct; no applied migration was edited.
- New indexes/constraints present; relations validated.
