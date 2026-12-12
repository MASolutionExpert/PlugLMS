/**
 * Export of the attendance register (pure, no Prisma or HTTP).
 *
 * Columns, right-to-left as shown in the UI: کد ملی، نام نام خانوادگی، وضعیت حضور غیاب، مدت زمان
 * حضور. The CSV is UTF-8 with a BOM and CRLF endings so Excel opens Persian text correctly; fields
 * are quoted per RFC 4180. In the workbook the national ID is written as text so Excel never
 * drops its leading zeros.
 */

import { formatPresenceDuration } from './shared';
import { csvField } from './report-csv';
import { buildXlsxWorkbook, type WorksheetCell } from './xlsx-writer';
import type { AttendanceRegisterRow } from './course-registers';

export const ATTENDANCE_HEADERS = [
  'کد ملی',
  'نام نام خانوادگی',
  'وضعیت حضور غیاب',
  'مدت زمان حضور',
] as const;

/** The presence text of one row: the formatted duration, marked while the participant is in the room. */
export function attendancePresenceText(row: AttendanceRegisterRow): string {
  const duration = formatPresenceDuration(row.durationSeconds);
  return row.inRoom ? `${duration} (در حال حضور)` : duration;
}

/** One attendance row as CSV fields, in ATTENDANCE_HEADERS order. */
function csvRowFields(row: AttendanceRegisterRow): Array<string | number | null> {
  return [
    row.nationalId ?? '',
    row.fullName,
    row.attended ? 'حاضر' : 'غایب',
    attendancePresenceText(row),
  ];
}

/** One attendance row as worksheet cells (all text — the national ID keeps its leading zeros). */
function xlsxRowCells(row: AttendanceRegisterRow): WorksheetCell[] {
  return csvRowFields(row).map((field) => ({ text: field === null ? '' : String(field) }));
}

/** Build the CSV text for the attendance register. */
export function buildAttendanceCsv(rows: ReadonlyArray<AttendanceRegisterRow>): string {
  const lines: string[] = [];
  lines.push(ATTENDANCE_HEADERS.map((header) => csvField(header)).join(','));
  for (const row of rows) {
    lines.push(csvRowFields(row).map((field) => csvField(field)).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Build the XLSX buffer for the attendance register. */
export function buildAttendanceXlsx(rows: ReadonlyArray<AttendanceRegisterRow>): Buffer {
  return buildXlsxWorkbook({
    docTitle: 'حضور و غیاب دوره',
    sheetName: 'حضور و غیاب',
    headers: ATTENDANCE_HEADERS,
    rows: rows.map(xlsxRowCells),
  });
}

/** Suggested download name, e.g. course-12-attendance-2026-12-12.csv */
export function attendanceFileName(courseId: number, now: Date = new Date()): string {
  const date = now.toISOString().slice(0, 10);
  return `course-${courseId}-attendance-${date}.csv`;
}

/** Suggested download name for the workbook, e.g. course-12-attendance-2026-12-12.xlsx */
export function attendanceXlsxFileName(courseId: number, now: Date = new Date()): string {
  return attendanceFileName(courseId, now).replace(/\.csv$/, '.xlsx');
}
