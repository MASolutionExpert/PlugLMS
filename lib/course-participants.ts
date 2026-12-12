import { prisma } from '@/lib/prisma';
import { makeAccessToken } from '@/lib/courses';
import { joinLinkExpiry, joinLinkState } from '@/lib/join-token';
import { displayPhone, isValidIranMobile, isValidIranNationalId, normalizeNationalId, normalizePhone } from '@/lib/shared';

/**
 * Course roster import — the single write path used by every enrollment flow: the single
 * participant popup (name + phone + national ID) and the Excel bulk import, both through
 * POST /api/courses/[id]/participants, and the legacy pasted phone list.
 *
 * Rules:
 * - Every row is validated and normalized first; invalid rows never touch the database and are
 *   reported back with their reason, so the operator can fix the file.
 * - Rows are deduplicated inside the batch (by phone, then by national ID).
 * - The whole batch is written in one transaction: users, PARTICIPANT role, course memberships
 *   and join links land together or not at all.
 * - An existing user is never overwritten destructively: a real name only replaces the
 *   placeholder name (the phone number) that the legacy import stored, and a national ID is only
 *   filled in when the user has none. The caller sees which rows were enriched.
 */

export interface RosterEntryInput {
  phone: string;
  fullName?: string;
  nationalId?: string;
}

export interface RosterRowError {
  row: number;
  reason: string;
}

export interface NormalizedRosterEntry {
  phone: string;
  fullName: string;
  nationalId: string | null;
}

export interface RosterOutcome {
  added: number;
  alreadyInCourse: number;
  usersCreated: number;
  usersEnriched: number;
  /** Rows that passed validation and were actually imported. */
  valid: number;
  duplicates: number;
  errors: RosterRowError[];
}

/**
 * Validate + normalize a batch of roster rows (pure, no database access).
 * Column contract: phone, national ID, full name. The phone must be a valid Iranian mobile. A
 * national ID must pass the Iranian checksum when present; Excel drops the leading zeros of codes
 * typed as numbers, so an 8–9 digit value is padded back to 10 first — the checksum then gates it.
 */
export function normalizeRosterEntries(entries: RosterEntryInput[]): {
  rows: NormalizedRosterEntry[];
  errors: RosterRowError[];
  duplicates: number;
} {
  const rows: NormalizedRosterEntry[] = [];
  const errors: RosterRowError[] = [];
  const seenPhones = new Set<string>();
  const seenNationalIds = new Set<string>();
  let duplicates = 0;

  entries.forEach((entry, index) => {
    const row = index + 1;
    const phone = normalizePhone(entry.phone ?? '');
    if (!isValidIranMobile(phone)) {
      errors.push({ row, reason: 'شماره موبایل نامعتبر است' });
      return;
    }
    const fullName = (entry.fullName ?? '').trim();
    if (!fullName) {
      errors.push({ row, reason: 'نام کامل لازم است' });
      return;
    }
    let nationalId: string | null = null;
    if (entry.nationalId && entry.nationalId.trim() !== '') {
      const digits = normalizeNationalId(entry.nationalId);
      nationalId = digits.padStart(10, '0');
      if (nationalId.length !== 10 || !isValidIranNationalId(nationalId)) {
        errors.push({ row, reason: 'کد ملی واردشده معتبر نیست' });
        return;
      }
    }
    if (seenPhones.has(phone)) {
      duplicates += 1;
      return;
    }
    if (nationalId && seenNationalIds.has(nationalId)) {
      duplicates += 1;
      return;
    }
    seenPhones.add(phone);
    if (nationalId) seenNationalIds.add(nationalId);
    rows.push({ phone, fullName, nationalId });
  });

  return { rows, errors, duplicates };
}

/** Import (create or reuse) the users of a roster and enroll them in the course. */
export async function importCourseRoster(courseId: number, entries: RosterEntryInput[]): Promise<RosterOutcome> {
  const { rows, errors, duplicates } = normalizeRosterEntries(entries);
  const empty: RosterOutcome = {
    added: 0,
    alreadyInCourse: 0,
    usersCreated: 0,
    usersEnriched: 0,
    valid: 0,
    duplicates,
    errors,
  };
  if (rows.length === 0) return empty;

  // National-ID conflicts must be detected before the transaction: a unique violation inside it
  // would roll the whole batch back. A row whose national ID already belongs to another user is
  // reported as an error row and dropped, instead of aborting the whole import.
  const nationalIds = rows.map((row) => row.nationalId).filter((value): value is string => !!value);
  const nidOwners = nationalIds.length
    ? await prisma.user.findMany({
        where: { nationalId: { in: nationalIds } },
        select: { id: true, nationalId: true, phone: true },
      })
    : [];
  const ownerByNationalId = new Map(nidOwners.map((owner) => [owner.nationalId as string, owner]));

  const accepted: NormalizedRosterEntry[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const owner = row.nationalId ? ownerByNationalId.get(row.nationalId) : undefined;
    if (owner && owner.phone !== row.phone) {
      errors.push({ row: index + 1, reason: 'این کد ملی قبلاً برای کاربر دیگری ثبت شده است' });
      continue;
    }
    accepted.push(row);
  }
  if (accepted.length === 0) {
    return { ...empty, duplicates, errors };
  }

  const phones = accepted.map((row) => row.phone);
  const existing = await prisma.user.findMany({
    where: { phone: { in: phones } },
    select: { id: true, phone: true, fullName: true, nationalId: true },
  });
  const existingByPhone = new Map(existing.map((user) => [user.phone, user]));

  // Which known users need an in-place enrichment (placeholder name → real name, missing
  // national ID → filled in)? Pure read-only computation, logged for the audit trail.
  let usersEnriched = 0;
  const enrichments: Array<{ id: number; fullName: string; nationalId: string | null }> = [];
  for (const row of accepted) {
    const known = existingByPhone.get(row.phone);
    if (!known) continue;
    const isPlaceholderName = known.fullName === displayPhone(row.phone);
    const nextFullName = isPlaceholderName ? row.fullName : known.fullName;
    const nextNationalId = known.nationalId ?? row.nationalId;
    if (nextFullName !== known.fullName || nextNationalId !== known.nationalId) {
      enrichments.push({ id: known.id, fullName: nextFullName, nationalId: nextNationalId });
      usersEnriched += 1;
    }
  }

  const outcome = await prisma.$transaction(async (tx) => {
    // Resolve every accepted phone to a user id: pre-existing users and the users this
    // transaction creates both need the course membership and the PARTICIPANT role.
    const userIdByPhone = new Map(existing.map((user) => [user.phone, user.id]));
    const missing = accepted.filter((row) => !userIdByPhone.has(row.phone));
    if (missing.length > 0) {
      // createMany + skipDuplicates: two operators importing the same roster at the same time do
      // not abort the transaction with a unique violation.
      await tx.user.createMany({
        data: missing.map((row) => ({ fullName: row.fullName, phone: row.phone, nationalId: row.nationalId, isActive: true })),
        skipDuplicates: true,
      });
      const created = await tx.user.findMany({
        where: { phone: { in: missing.map((row) => row.phone) } },
        select: { id: true, phone: true },
      });
      const createdIdByPhone = new Map(created.map((user) => [user.phone, user.id]));
      for (const row of missing) {
        const id = createdIdByPhone.get(row.phone);
        if (id === undefined) {
          throw new Error('participant import could not resolve every phone number');
        }
        userIdByPhone.set(row.phone, id);
      }
    }

    for (const patch of enrichments) {
      await tx.user.update({ where: { id: patch.id }, data: { fullName: patch.fullName, nationalId: patch.nationalId } });
    }

    const participantRole = await tx.role.findUnique({ where: { name: 'PARTICIPANT' }, select: { id: true } });
    const memberIds = new Set(
      (
        await tx.courseParticipant.findMany({
          where: { courseId, userId: { in: [...userIdByPhone.values()] } },
          select: { userId: true },
        })
      ).map((membership) => membership.userId),
    );
    const toAdd = accepted.filter((row) => {
      const userId = userIdByPhone.get(row.phone);
      return userId !== undefined && !memberIds.has(userId);
    });
    if (toAdd.length > 0) {
      await tx.courseParticipant.createMany({
        data: toAdd.map((row) => ({ courseId, userId: userIdByPhone.get(row.phone)! })),
        skipDuplicates: true,
      });
    }
    if (participantRole) {
      // The PARTICIPANT role is idempotent: an existing user that never had it gets it back, so
      // every imported participant can sign in.
      const allUsers = await tx.user.findMany({
        where: { phone: { in: phones } },
        select: { id: true },
      });
      await tx.userRole.createMany({
        data: allUsers.map((user) => ({ userId: user.id, roleId: participantRole.id })),
        skipDuplicates: true,
      });
    }

    // Join links: keep a still-valid link, replace a dead (used/expired/missing) one.
    const tokens = await tx.courseAccessToken.findMany({ where: { courseId, phone: { in: phones } } });
    const tokenByPhone = new Map(tokens.map((token) => [token.phone, token]));
    const issuedAt = new Date();
    const expiresAt = joinLinkExpiry(issuedAt);
    for (const phone of phones) {
      const existingToken = tokenByPhone.get(phone);
      if (!existingToken) {
        await tx.courseAccessToken.create({ data: { courseId, phone, token: makeAccessToken(), expiresAt } });
      } else if (joinLinkState(existingToken, issuedAt) !== 'active') {
        await tx.courseAccessToken.update({
          where: { id: existingToken.id },
          data: { token: makeAccessToken(), expiresAt, usedAt: null },
        });
      }
    }

    return {
      added: toAdd.length,
      alreadyInCourse: accepted.length - toAdd.length,
      usersCreated: missing.length,
      usersEnriched,
    };
  });

  return { ...outcome, valid: accepted.length, duplicates, errors };
}
