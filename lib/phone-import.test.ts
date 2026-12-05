import { extractPhone, parsePhoneList } from './phone-import';

describe('extractPhone', () => {
  it('extracts digits from a cell with spaces and dashes', () => {
    expect(extractPhone('0912 345 6789')).toBe('09123456789');
    expect(extractPhone('0912-345-6789')).toBe('09123456789');
  });

  it('returns an empty string for a name', () => {
    expect(extractPhone('علی رضایی')).toBe('');
    expect(extractPhone('Ali')).toBe('');
  });
});

describe('parsePhoneList', () => {
  it('parses comma and newline separated numbers', () => {
    const result = parsePhoneList('09123456789, 09351112233\n09901234567');
    expect(result.valid).toEqual(['9123456789', '9351112233', '9901234567']);
    expect(result.invalid).toEqual([]);
    expect(result.duplicates).toBe(0);
  });

  it('normalizes +98, 0098 and Persian digits', () => {
    const result = parsePhoneList('+989123456789\n00989351112233\n۰۹۹۰۱۲۳۴۵۶۷');
    expect(result.valid).toEqual(['9123456789', '9351112233', '9901234567']);
  });

  it('drops duplicates but counts them', () => {
    const result = parsePhoneList('09123456789\n+989123456789');
    expect(result.valid).toEqual(['9123456789']);
    expect(result.duplicates).toBe(1);
  });

  it('reports invalid entries without aborting the import', () => {
    const result = parsePhoneList('09123456789\n12345\nnot-a-phone');
    expect(result.valid).toEqual(['9123456789']);
    expect(result.invalid).toEqual(['12345']);
  });

  it('accepts a "name,phone" row', () => {
    const result = parsePhoneList('علی رضایی, 09123456789');
    expect(result.valid).toEqual(['9123456789']);
    expect(result.invalid).toEqual([]);
  });
});
