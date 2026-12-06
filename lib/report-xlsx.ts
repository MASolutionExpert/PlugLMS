import type { CourseReport, CourseReportRow } from './reports';
import { reportFileName } from './report-csv';

/**
 * Minimal, standards-compliant XLSX writer for the course report.
 *
 * The file is a plain ZIP container (no compression — "stored" entries) holding the five OOXML
 * parts Excel requires: `[Content_Types].xml`, `_rels/.rels`, `xl/workbook.xml`, the workbook
 * relationships and the worksheet itself. Cells use inline strings (`t="inlineStr"`) so there is no
 * shared-string table to maintain. Keeping the container dependency-free (no library, no native
 * module) means the same code runs in the Next.js server and in the test suite.
 */

const CONTENT_TYPES = [
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`,
  `  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`,
  `  <Default Extension="xml" ContentType="application/xml"/>`,
  `  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
  `  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`,
  `  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  `</Types>`,
].join('\n');

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`;

const CORE_PROPS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://pubs.openxmlformats.org/metadata/core-properties/types" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>گزارش دوره</dc:title>
  <dc:creator>PlugLMS</dc:creator>
</cp:coreProperties>`;

const WORKBOOK = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="گزارش" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>`;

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

/** Escape characters that are illegal inside XML text or a quoted attribute. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** One worksheet cell; numbers keep a numeric type so Excel can sum them. */
type WorksheetCell = { readonly text?: string; readonly number?: number | null };

function cellXml(row: number, column: number, cell: WorksheetCell): string {
  const reference = `${columnLetter(column)}${row}`;
  if (typeof cell.number === 'number') {
    return `<c r="${reference}"><v>${cell.number}</v></c>`;
  }
  const text = cell.text ?? '';
  return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

/** Convert a 1-based column number to its Excel letters (1→A, 26→Z, 27→AA). */
function columnLetter(index: number): string {
  if (!Number.isInteger(index) || index < 1) throw new Error(`invalid column index: ${index}`);
  let n = index - 1;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
}

/** Previous column header row reused for tests; declared for readability of the sheet. */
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

function worksheetXml(report: CourseReport): string {
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`,
    `<sheetData>`,
  ];
  const headerCells = HEADERS.map((header, column) => cellXml(1, column + 1, { text: header }));
  lines.push(`<row r="1">${headerCells.join('')}</row>`);
  report.rows.forEach((row, index) => {
    lines.push(`<row r="${index + 2}">${rowFields(row).map((cell, column) => cellXml(index + 2, column + 1, cell)).join('')}</row>`);
  });
  lines.push(`</sheetData>`);
  lines.push(`</worksheet>`);
  return lines.join('\n');
}

/**
 * ZIP container writer (stored entries).
 *
 * A ZIP is a sequence of local file headers, the raw entry bytes and a central directory followed by
 * the end-of-central-directory record. `crc32` is computed over the uncompressed bytes; because
 * entries are stored (method 0) the compressed and uncompressed sizes are identical.
 */

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let crc = -1;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

type ZipEntry = { readonly name: string; readonly data: Buffer };

/** DOS date/time pair (1980-epoch) packed into the ZIP headers. */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, date: day };
}

function createZip(entries: readonly ZipEntry[], now = new Date()): Buffer {
  const localParts: Buffer[] = [];
  const centralRecords: Buffer[] = [];
  let localOffset = 0;
  const { time: dosTime, date: dosDate } = dosDateTime(now);

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const body = entry.data;
    const checksum = crc32(body);
    // Local file header (30 bytes fixed + name).
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0); // signature
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags (no data descriptor)
    local.writeUInt16LE(0, 8); // compression: stored
    local.writeUInt16LE(dosTime, 10); // modification time
    local.writeUInt16LE(dosDate, 12); // modification date (DOS epoch)
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28); // extra length
    nameBytes.copy(local, 30);
    localParts.push(local, body);

    // Central directory record (46 bytes fixed + name).
    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30); // extra length
    central.writeUInt16LE(0, 32); // comment length
    central.writeUInt16LE(0, 34); // disk number
    central.writeUInt16LE(0, 36); // internal attributes
    central.writeUInt32LE(0, 38); // external attributes
    central.writeUInt32LE(localOffset, 42);
    nameBytes.copy(central, 46);
    centralRecords.push(central);

    localOffset += local.length + body.length;
  }

  const centralDirectory = Buffer.concat(centralRecords);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // signature
  end.writeUInt16LE(0, 4); // number of this disk
  end.writeUInt16LE(0, 6); // disk where the central directory starts
  end.writeUInt16LE(entries.length, 8); // entries on this disk
  end.writeUInt16LE(entries.length, 10); // total entries
  end.writeUInt32LE(centralDirectory.length, 12); // central directory size (bytes)
  end.writeUInt32LE(localOffset, 16); // offset of the start of the central directory
  end.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirectory, end]);
}

/** Build the XLSX buffer for a report. */
export function buildReportXlsx(report: CourseReport): Buffer {
  return createZip([
    { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(ROOT_RELS, 'utf8') },
    { name: 'docProps/core.xml', data: Buffer.from(CORE_PROPS, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(WORKBOOK, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(WORKBOOK_RELS, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(STYLES, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(worksheetXml(report), 'utf8') },
  ]);
}

/** Suggested download name, e.g. course-12-report-2026-12-06.xlsx */
export function reportXlsxFileName(courseId: number, now: Date = new Date()): string {
  // Reuse the CSV name (and its date derivation); only the extension differs.
  return reportFileName(courseId, now).replace(/\.csv$/, '.xlsx');
}
