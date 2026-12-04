import { normalizePhone } from '@pluglms/shared';

/**
 * Mirrors the phone-parsing rule used by CoursesService.addParticipants:
 * accept single, comma/newline/semicolon separated numbers, dedupe, drop blanks, normalize to DB shape.
 */
function parsePhones(input: { phones?: string; phoneList?: string[] }): string[] {
  const raw: string[] = [];
  if (input.phoneList) raw.push(...input.phoneList);
  if (input.phones) raw.push(...String(input.phones).split(/[,\n\r;]+/));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const norm = normalizePhone(item);
    if (!norm) continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

describe('parsePhones (phase 2 participant input)', () => {
  it('parses a single number', () => {
    expect(parsePhones({ phones: '09123456789' })).toEqual(['9123456789']);
  });

  it('parses comma and newline separated numbers', () => {
    expect(parsePhones({ phones: '09123456789, 09121112233\n09331234567' })).toEqual([
      '9123456789',
      '9121112233',
      '9331234567',
    ]);
  });

  it('deduplicates and drops blanks/invalid separators only', () => {
    expect(parsePhones({ phones: '09123456789, 09123456789,, 09123456789' })).toEqual(['9123456789']);
  });

  it('accepts an array input and normalizes each entry', () => {
    expect(parsePhones({ phoneList: ['+989123456789', '۰۹۱۲۳۴۵۶۷۸۹'] })).toEqual(['9123456789']);
  });

  it('returns empty for no valid input', () => {
    expect(parsePhones({})).toEqual([]);
    expect(parsePhones({ phones: ',,,' })).toEqual([]);
  });
});
