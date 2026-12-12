/**
 * The register exports are pure: same columns as the UI tabs, BOM + CRLF CSV for Excel, and a
 * native workbook through the shared XLSX writer (national IDs as text so leading zeros survive).
 */

import { buildAttendanceCsv, attendanceFileName, buildAttendanceXlsx } from './attendance-export';
import { buildGradesCsv, gradesFileName, buildGradesXlsx } from './grades-export';
import type { AttendanceRegisterRow, GradesRegisterRow } from './course-registers';

const attendanceRow: AttendanceRegisterRow = {
  userId: 1,
  fullName: 'علی رضایی',
  nationalId: '0012345678',
  attended: true,
  inRoom: true,
  durationSeconds: 1385,
};

const absentRow: AttendanceRegisterRow = {
  userId: 2,
  fullName: 'مریم کریمی',
  nationalId: null,
  attended: false,
  inRoom: false,
  durationSeconds: 0,
};

const gradesRow: GradesRegisterRow = {
  userId: 1,
  fullName: 'علی رضایی',
  nationalId: '0012345678',
  awarded: 80,
  total: 100,
  percentage: 80,
  inProgress: false,
};

describe('attendance export', () => {
  it('writes the exact four columns with the BOM and CRLF endings', () => {
    const csv = buildAttendanceCsv([attendanceRow, absentRow]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('کد ملی,نام نام خانوادگی,وضعیت حضور غیاب,مدت زمان حضور');
    // No comma inside these fields, so RFC 4180 quoting does not kick in.
    expect(lines[1]).toBe('0012345678,علی رضایی,حاضر,23 دقیقه و 5 ثانیه (در حال حضور)');
    expect(lines[2]).toBe(',مریم کریمی,غایب,0 ثانیه');
    expect(lines[3]).toBe('');
  });
});

describe('grades export', () => {
  it('writes the exact three columns', () => {
    const csv = buildGradesCsv([gradesRow]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('کد ملی,نام نام خانوادگی,نمره کسب شده');
    expect(lines[1]).toBe('0012345678,علی رضایی,80 از 100');
  });

  it('marks an ungraded attempt in the score column', () => {
    const csv = buildGradesCsv([{ ...gradesRow, awarded: null, total: null, percentage: null, inProgress: true }]);
    expect(csv.slice(1).split('\r\n')[1]).toBe('0012345678,علی رضایی,در حال آزمون');
  });

  it('names the file after the course and the date', () => {
    expect(gradesFileName(12, new Date('2026-12-12T00:00:00Z'))).toBe('course-12-grades-2026-12-12.csv');
  });

  it('builds a workbook through the shared writer', () => {
    const buffer = buildGradesXlsx([gradesRow]);
    expect(buffer.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04])); // ZIP signature
  });
});
