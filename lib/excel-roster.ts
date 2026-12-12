import ExcelJS from 'exceljs';
import { RosterEntryInput } from '@/lib/course-participants';

/**
 * Excel roster reader for the bulk participant import (افزودن گروهی).
 *
 * Column contract — exactly three columns, left to right:
 *   1. phone number (شماره)
 *   2. Iranian national ID (کد ملی)
 *   3. full name (نام نام خانوادگی)
 *
 * The reader is defensive because operator files come from everywhere: cells may hold numbers,
 * strings, rich text or formula results, national IDs often arrive without their leading zeros
 * (Excel strips them), and many sheets carry a header row. A header row is detected and skipped;
 * every data row must still satisfy the checksum validation downstream.
 */

/** Hard cap shared with the API layer (addParticipantsSchema allows at most 1000 rows). */
export const ROSTER_MAX_ROWS = 1000;

export interface ExcelRosterResult {
  entries: RosterEntryInput[];
  /** Non-empty rows that could not be read into the three-column shape. */
  malformed: number[];
}

/** Cell value → trimmed display string (numbers, formulas, rich text, dates). */
function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => String(part.text ?? '')).join('').trim();
    }
    if ('result' in value) return cellToString(value.result as ExcelJS.CellValue);
    if ('text' in value) return String(value.text ?? '').trim();
    if (value instanceof Date) return value.toISOString();
    return '';
  }
  return String(value).trim();
}

export async function parseRosterWorkbook(buffer: Buffer): Promise<ExcelRosterResult> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const sheet = workbook.worksheets[0];
  if (!sheet) return { entries: [], malformed: [] };

  const entries: RosterEntryInput[] = [];
  const malformed: number[] = [];
  let headerSkipped = false;

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const c1 = cellToString(row.getCell(1).value);
    const c2 = cellToString(row.getCell(2).value);
    const c3 = cellToString(row.getCell(3).value);

    // The very first non-empty row may be a header: it names the columns and holds no phone.
    if (!headerSkipped) {
      headerSkipped = true;
      if (!c1 || !/\d/.test(c1)) return; // header or empty lead row
    }

    if (!c1 && !c2 && !c3) return;
    if (!c1) {
      malformed.push(rowNumber);
      return;
    }
    if (entries.length >= ROSTER_MAX_ROWS) return;
    entries.push({ phone: c1, nationalId: c2 || undefined, fullName: c3 || undefined });
  });

  return { entries, malformed };
}
