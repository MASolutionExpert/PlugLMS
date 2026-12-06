/**
 * Phase 4 — CSV export of the course report (pure, no Prisma or HTTP).
 *
 * The file is written as UTF-8 with a BOM so Excel opens Persian text correctly. Fields that
 * contain a comma, quote or newline are quoted per RFC 4180, so the output is a valid CSV rather
 * than a naive join. A genuine .xlsx export is deferred to the cleanup phase (charter section 5).
 */

import type { CourseReport, CourseReportRow } from './reports';

export type { CourseReport, CourseReportRow } from './reports';

/** Columns in the exported file, in order. */
const HEADERS = [
  'نام',
  'شماره موبایل',
  'حضور',
  'زمان ورود',
  'منبع ورود',
  'تعداد ورود',
  'شرکت در آزمون',
  'امتیاز',
  'از',
  'درصد',
] as const;

/** Quote one CSV field per RFC 4180 when it contains a delimiter, quote or line break. */
export function csvField(value: string | number | null): string {
  if (value === null) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** One report row as CSV fields, in HEADERS order. */
function rowFields(row: CourseReportRow): Array<string | number | null> {
  return [
    row.fullName,
    row.phone,
    row.attended ? 'حاضر' : 'غایب',
    row.joinedAt ?? '',
    row.joinSource === 'webinar'
      ? 'ورود به وبینار'
      : row.joinSource === 'link'
        ? 'لینک اختصاصی'
        : row.joinSource === 'dashboard'
          ? 'پنل کاربر'
          : '',
    row.joinCount,
    row.examTaken ? 'بله' : 'خیر',
    row.awarded,
    row.total,
    row.percentage,
  ];
}

/**
 * Build the CSV text for a course report. The result starts with a BOM and uses CRLF line
 * endings, which is what Excel expects when opening a Persian CSV.
 */
export function buildReportCsv(report: CourseReport): string {
  const lines: string[] = [];
  lines.push(HEADERS.map((header) => csvField(header)).join(','));
  for (const row of report.rows) {
    lines.push(rowFields(row).map((field) => csvField(field)).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Suggested download name, e.g. course-12-report-2026-12-06.csv */
export function reportFileName(courseId: number, now: Date = new Date()): string {
  const date = now.toISOString().slice(0, 10);
  return `course-${courseId}-report-${date}.csv`;
}
