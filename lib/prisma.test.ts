/**
 * The two Prisma error codes this stage relies on are pinned here: a unique-constraint violation is
 * an expected outcome of a race (attendance, role assignment), while a missing cursor row must be
 * handled as an empty page instead of a crash. A wrong classification would either abort a
 * transaction that is allowed to continue or hide a real failure.
 */

import { isRecordNotFoundError, isUniqueConstraintError } from './prisma';

describe('isUniqueConstraintError', () => {
  it('recognises the P2002 code', () => {
    expect(isUniqueConstraintError({ code: 'P2002' })).toBe(true);
  });

  it('rejects every other error shape', () => {
    expect(isUniqueConstraintError({ code: 'P2025' })).toBe(false);
    expect(isUniqueConstraintError(new Error('boom'))).toBe(false);
    expect(isUniqueConstraintError(null)).toBe(false);
    expect(isUniqueConstraintError('P2002')).toBe(false);
  });
});

describe('isRecordNotFoundError', () => {
  it('recognises the P2025 code', () => {
    expect(isRecordNotFoundError({ code: 'P2025' })).toBe(true);
  });

  it('rejects every other error shape', () => {
    expect(isRecordNotFoundError({ code: 'P2002' })).toBe(false);
    expect(isRecordNotFoundError(new Error('boom'))).toBe(false);
    expect(isRecordNotFoundError(undefined)).toBe(false);
  });
});
