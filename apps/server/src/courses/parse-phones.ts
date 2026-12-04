import { normalizePhone } from '@pluglms/shared';

/**
 * Split a raw phone input into normalized DB-shape numbers.
 * Accepts either a delimited string (comma / newline / semicolon) or an array of numbers.
 * Drops blanks, deduplicates, and normalizes each entry to the DB shape (no leading zero).
 */
export function parsePhones(input: { phones?: string; phoneList?: string[] }): string[] {
  const raw: string[] = [];
  if (input.phoneList) raw.push(...input.phoneList);
  if (input.phones) raw.push(...String(input.phones).split(/[,.\n\r;]+/));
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
