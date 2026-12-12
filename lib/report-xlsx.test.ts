import { buildReportXlsx, reportXlsxFileName } from '@/lib/report-xlsx';
import type { CourseReport } from '@/lib/report-csv';

const report = (): CourseReport => ({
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
      fullName: 'کاربر، حاضر',
      phone: '09123456789',
      attended: true,
      joinedAt: '2026-12-06T10:00:00.000Z',
      joinSource: 'webinar',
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
});

interface ZipEntry {
  name: string;
  data: Buffer;
}

/** Minimal ZIP reader: walk local file headers and return the uncompressed entry bytes. */
function readZipEntries(zip: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const method = zip.readUInt16LE(offset + 8);
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const name = zip.toString('utf8', offset + 30, offset + 30 + nameLength);
    const dataStart = offset + 30 + nameLength + extraLength;
    const data = zip.subarray(dataStart, dataStart + size);
    if (method !== 0) throw new Error(`entry ${name} is not stored`);
    entries.set(name, Buffer.from(data));
    offset = dataStart + size;
  }
  return entries;
}

function sheetXml(zip: Buffer): string {
  const entries = readZipEntries(zip);
  return entries.get('xl/worksheets/sheet1.xml')!.toString('utf8');
}

describe('report xlsx export', () => {
  it('rewrites the CSV extension into a .xlsx file name', () => {
    expect(reportXlsxFileName(12, new Date('2026-12-06T00:00:00Z'))).toBe('course-12-report-2026-12-06.xlsx');
  });

  it('produces a stored ZIP with the seven OOXML parts Excel needs', () => {
    const zip = buildReportXlsx(report());
    const entries = readZipEntries(zip);
    expect([...entries.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
  });

  it('writes a header row plus one worksheet row per participant', () => {
    const zip = buildReportXlsx(report());
    const xml = sheetXml(zip);
    expect(xml).toContain('<sheetData>');
    expect(xml).toContain('t="inlineStr"');
    expect(xml).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve">نام</t></is></c>');
    expect(xml).toContain('xml:space="preserve">کاربر، حاضر</t>');
    // Awarded points sit in column H (I is the exam's maximum score), join count in F.
    expect(xml).toContain('<c r="H2"><v>80</v></c>');
    expect(xml).toContain('<c r="F2"><v>2</v></c>');
    // 1 header row + 2 participant rows.
    expect(xml.split('<row ').length - 1).toBe(3);
  });

  it('escapes XML-sensitive characters in names and values', () => {
    const data = report();
    data.rows[0].fullName = 'a & b <c>';
    const xml = sheetXml(buildReportXlsx(data));
    expect(xml).toContain('a &amp; b &lt;c&gt;');
    expect(xml).not.toContain('a & b <c>');
  });

  it('keeps the container layout stable (stored entries, valid EOCD record)', () => {
    const zip = buildReportXlsx(report());
    const eocd = zip.length - 22;
    expect(zip.readUInt32LE(eocd)).toBe(0x06054b50);
    expect(zip.readUInt16LE(eocd + 8)).toBe(7); // entries on this disk
    expect(zip.readUInt16LE(eocd + 10)).toBe(7); // total entries
    expect(zip.readUInt32LE(eocd + 12)).toBeGreaterThan(0); // central directory size (bytes)
    expect(zip.readUInt32LE(eocd + 16)).toBeGreaterThan(0); // offset of the central directory
    expect(zip.length).toBeGreaterThan(200);
  });
});
