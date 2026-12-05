import { isValidIranMobile, normalizePhone } from './shared';

export interface PhoneListResult {
  /** Unique valid numbers in DB shape (no leading zero). */
  valid: string[];
  /** Entries that contain digits but are not valid Iranian mobile numbers (as typed). */
  invalid: string[];
  /** Number of duplicate entries that were dropped. */
  duplicates: number;
}

/**
 * Parse a pasted/CSV list of phone numbers. Accepts commas, semicolons, tabs, newlines and spaces
 * as separators, plus Persian/Arabic digits and the +98 / 0098 / 9 formats. A line may also be
 * "name,phone" (or "phone,name"); cells without digits are treated as names and ignored.
 */
export function parsePhoneList(input: string): PhoneListResult {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  let duplicates = 0;

  for (const rawLine of String(input ?? '').split(/[\n\r]+/)) {
    const line = rawLine.trim();
    if (!line) continue;

    for (const cell of line.split(/[,;\t]+/)) {
      const digits = digitsOf(cell);
      if (!digits) continue;

      if (!isValidIranMobile(digits)) {
        if (!invalid.includes(cell.trim())) invalid.push(cell.trim());
        continue;
      }

      const normalized = normalizePhone(digits);
      if (seen.has(normalized)) {
        duplicates += 1;
        continue;
      }
      seen.add(normalized);
      valid.push(normalized);
    }
  }

  return { valid, invalid, duplicates };
}

/** All digits of a cell (Persian/Arabic digits converted), or '' when the cell has none. */
export function digitsOf(cell: string): string {
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  return cell
    .trim()
    .replace(/[۰-۹]/g, (digit) => String(fa.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String(ar.indexOf(digit)))
    .replace(/[^\d+]/g, '')
    .replace(/(?!^)\+/g, '');
}

/** Digits of a cell if it looks like a phone number (at least 7 digits), otherwise ''. */
export function extractPhone(cell: string): string {
  const digits = digitsOf(cell);
  return /\d{7,}/.test(digits) ? digits : '';
}
