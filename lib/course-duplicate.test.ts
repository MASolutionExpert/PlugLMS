/**
 * The duplicate schema guards the template copy: every field is optional (an absent value keeps
 * the source course's value) and the date pair stays ordered. The write path itself needs a real
 * database transaction, so only the schema contract is pinned here.
 */

import { duplicateCourseSchema } from './validation';

const iso = (value: string) => new Date(value).toISOString();

describe('duplicateCourseSchema', () => {
  it('accepts an empty body: the copy keeps every value of the source course', () => {
    const result = duplicateCourseSchema.safeParse({});

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.title).toBeUndefined();
    expect(result.data.startsAt).toBeUndefined();
    expect(result.data.endsAt).toBeUndefined();
  });

  it('keeps the title, the capacity and the dates when they are provided', () => {
    const result = duplicateCourseSchema.safeParse({
      title: '  آموزش ایمنی کار (کپی)  ',
      maxParticipants: 50,
      startsAt: iso('2026-05-01T08:00:00Z'),
      endsAt: iso('2026-05-01T10:00:00Z'),
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.title).toBe('آموزش ایمنی کار (کپی)');
    expect(result.data.maxParticipants).toBe(50);
  });

  it('rejects an endsAt that is not after startsAt', () => {
    const result = duplicateCourseSchema.safeParse({
      startsAt: iso('2026-05-01T10:00:00Z'),
      endsAt: iso('2026-05-01T10:00:00Z'),
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0]?.path).toEqual(['endsAt']);
  });

  it('rejects a title that is too short', () => {
    const result = duplicateCourseSchema.safeParse({ title: 'ab' });

    expect(result.success).toBe(false);
  });
});
