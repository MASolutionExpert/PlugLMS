/**
 * Export of the grades register (pure, no Prisma or HTTP).
 *
 * Columns, right-to-left as shown in the UI: کد ملی، نام نام خانوادگی، نمره کسب شده. The CSV is
 * UTF-8 with a BOM and CRLF endings so Excel opens Persian text correctly; fields are quoted per
 * RFC 4180. In the workbook the national ID is written as text so Excel never drops its leading
 * zeros, and the score is a number.
 */

import { csvField } from './report-csv';
import { buildXlsxWorkbook, type WorksheetCell } from './xlsx-writer';
import type { GradesRegisterRow } from './course-registers';

export const GRADES_HEADERS = ['کد ملی', 'نام نام خانوادگی', 'نمره کسب شده'] as const;

/** The score text of one row: the grade on its scale, or "در حال آزمون" while ungraded. */
export function gradesScoreText(row: GradesRegisterRow): string {
  if (row.inProgress || row.awarded === null) return 'در حال آزمون';
  return `${row.awarded} از ${row.total}`;
}

/** One grades row as CSV fields, in GRADES_HEADERS order. */
function csvRowFields(row: GradesRegisterRow): Array<string | number | null> {
  return [
    row.nationalId ?? '',
    row.fullName,
    gradesScoreText(row),
  ];
}

/** One grades row as worksheet cells; the national ID is text, the rest text for the Persian score. */
function xlsxRowCells(row: GradesRegisterRow): WorksheetCell[] {
  return csvRowFields(row).map((field) => ({ text: field === null ? '' : String(field) }));
}

/** Build the CSV text for the grades register. */
export function buildGradesCsv(rows: ReadonlyArray<GradesRegisterRow>): string {
  const lines: string[] = [];
  lines.push(GRADES_HEADERS.map((header) => csvField(header)).join(','));
  for (const row of rows) {
    lines.push(csvRowFields(row).map((field) => csvField(field)).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Build the XLSX buffer for the grades register. */
export function buildGradesXlsx(rows: ReadonlyArray<GradesRegisterRow>): Buffer {
  return buildXlsxWorkbook({
    docTitle: 'نمرات دوره',
    sheetName: 'نمرات',
    headers: GRADES_HEADERS,
    rows: rows.map(xlsxRowCells),
  });
}

/** Suggested download name, e.g. course-12-grades-2026-12-12.csv */
export function gradesFileName(courseId: number, now: Date = new Date()): string {
  const date = now.toISOString().slice(0, 10);
  return `course-${courseId}-grades-${date}.csv`;
}

/** Suggested download name for the workbook, e.g. course-12-grades-2026-12-12.xlsx */
export function gradesXlsxFileName(courseId: number, now: Date = new Date()): string {
  return gradesFileName(courseId, now).replace(/\.csv$/, '.xlsx');
}
