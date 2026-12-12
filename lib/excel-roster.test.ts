import ExcelJS from 'exceljs';
import { parseRosterWorkbook } from './excel-roster';

async function buildWorkbook(rows: ExcelJS.CellValue[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('roster');
  for (const row of rows) sheet.addRow(row);
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

describe('parseRosterWorkbook', () => {
  it('reads the three columns left→right and skips a header row', async () => {
    const buffer = await buildWorkbook([
      ['شماره', 'کد ملی', 'نام نام خانوادگی'],
      ['09123456789', '6101234568', 'علی رضایی'],
      [93511112233, 123456789, 'مریم کریمی'], // Excel stripped the leading zeros of the ID
    ]);
    const { entries, malformed } = await parseRosterWorkbook(buffer);
    expect(malformed).toEqual([]);
    expect(entries).toEqual([
      { phone: '09123456789', nationalId: '6101234568', fullName: 'علی رضایی' },
      { phone: '93511112233', nationalId: '123456789', fullName: 'مریم کریمی' },
    ]);
  });

  it('reads a rich-text name cell', async () => {
    const buffer = await buildWorkbook([
      ['09123456789', '6101234568', { richText: [{ text: 'علی ', font: { bold: true } }, { text: 'رضایی' }] }],
    ]);
    const { entries } = await parseRosterWorkbook(buffer);
    expect(entries[0].fullName).toBe('علی رضایی');
  });

  it('reports rows without a phone as malformed', async () => {
    const buffer = await buildWorkbook([
      ['شماره', 'کد ملی', 'نام نام خانوادگی'],
      ['', '6101234568', 'بی شماره'],
      ['09123456789', '6101234568', 'علی رضایی'],
    ]);
    const { entries, malformed } = await parseRosterWorkbook(buffer);
    expect(entries).toHaveLength(1);
    expect(malformed).toEqual([2]);
  });

  it('returns nothing for an empty sheet', async () => {
    const buffer = await buildWorkbook([[], []]);
    const { entries, malformed } = await parseRosterWorkbook(buffer);
    expect(entries).toEqual([]);
    expect(malformed).toEqual([]);
  });
});
