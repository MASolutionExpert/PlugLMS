import { buildReportCsv, csvField, reportFileName, type CourseReport } from '@/lib/report-csv';

/** Minimal report fixture covering the field shapes (attended/absent, graded/ungraded). */
function makeReport(): CourseReport {
  return {
    course: { id: 1, title: 'دوره آزمایشی', status: 'active', startsAt: null, endsAt: null, participantCount: 2, maxParticipants: 100 },
    exam: { exists: true, title: 'آزمون', status: 'open', maximumScore: 100 },
    summary: {
      participants: 2,
      attended: 1,
      absent: 1,
      attendanceRate: 50,
      gradedCount: 1,
      averageScore: 80,
      averagePercentage: 80,
    },
    rows: [
      {
        userId: 1,
        fullName: 'کاربر حاضر',
        phone: '09123456789',
        attended: true,
        joinedAt: '2026-12-06T10:00:00.000Z',
        joinSource: 'dashboard',
        joinCount: 2,
        examTaken: true,
        awarded: 80,
        total: 100,
        percentage: 80,
      },
      {
        userId: 2,
        fullName: 'کاربر غایب',
        phone: '09351112233',
        attended: false,
        joinedAt: null,
        joinSource: null,
        joinCount: 0,
        examTaken: false,
        awarded: null,
        total: null,
        percentage: null,
      },
    ],
    nextCursor: null,
  };
}

describe('report csv export', () => {
  it('quotes a field containing a delimiter, quote or newline', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line1\nline2')).toBe('"line1\nline2"');
    expect(csvField(null)).toBe('');
    expect(csvField(80)).toBe('80');
  });

  it('writes a header row, one row per participant, and Persian labels', () => {
    const csv = buildReportCsv(makeReport());
    const lines = csv.split('\r\n');
    // split: [BOM+header, row1, row2, '' (trailing newline)]
    expect(lines.length).toBe(4);
    expect(lines[0].startsWith('\uFEFF')).toBe(true);
    expect(lines[0]).toContain('نام,شماره موبایل,حضور');
    expect(lines[1]).toContain('حاضر');
    expect(lines[1]).toContain('پنل کاربر');
    expect(lines[2]).toContain('غایب');
    // Ungraded row leaves the score cells empty.
    expect(lines[2]).toContain(',,');
  });

  it('escapes a name containing a comma so column count stays intact', () => {
    const report = makeReport();
    report.rows[0].fullName = 'نام,تست';
    const csv = buildReportCsv(report);
    const lines = csv.split('\r\n');
    expect(lines[1]).toContain('"نام,تست"');
    // Still exactly the header field count on the header row.
    expect(lines[0].replace('\uFEFF', '').split(',').length).toBe(10);
  });

  it('suggests a filename with the course id and today date', () => {
    expect(reportFileName(12, new Date('2026-12-06T00:00:00Z'))).toBe('course-12-report-2026-12-06.csv');
  });
});
