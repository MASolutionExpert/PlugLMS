import type { CourseReport, CourseReportRow } from './reports';
import { reportFileName } from './report-csv';
import { buildXlsxWorkbook, type WorksheetCell } from './xlsx-writer';

/**
 * Native .xlsx export of the course report.
 *
 * The workbook container is shared (lib/xlsx-writer.ts); this module only maps the report to
 * worksheet cells. The output is byte-compatible with the pre-refactor writer (same seven ZIP
 * entries, same sheet1.xml layout).
 */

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

function rowFields(row: CourseReportRow): WorksheetCell[] {
  return [
    { text: row.fullName },
    { text: row.phone },
    { text: row.attended ? 'حاضر' : 'غایب' },
    { text: row.joinedAt ?? '' },
    {
      text:
        row.joinSource === 'webinar'
          ? 'ورود به وبینار'
          : row.joinSource === 'link'
            ? 'لینک اختصاصی'
            : row.joinSource === 'dashboard'
              ? 'پنل کاربر'
              : '',
    },
    { number: row.joinCount },
    { text: row.examTaken ? 'بله' : 'خیر' },
    { number: row.awarded },
    { number: row.total },
    { number: row.percentage },
  ];
}

/** Build the XLSX buffer for a report. */
export function buildReportXlsx(report: CourseReport): Buffer {
  return buildXlsxWorkbook({
    docTitle: 'گزارش دوره',
    sheetName: 'گزارش',
    headers: HEADERS,
    rows: report.rows.map(rowFields),
  });
}

/** Suggested download name, e.g. course-12-report-2026-12-06.xlsx */
export function reportXlsxFileName(courseId: number, now: Date = new Date()): string {
  // Reuse the CSV name (and its date derivation); only the extension differs.
  return reportFileName(courseId, now).replace(/\.csv$/, '.xlsx');
}
