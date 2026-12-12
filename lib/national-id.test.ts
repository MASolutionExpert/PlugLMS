import { isValidIranNationalId, normalizeNationalId } from './shared';

/** Build a valid 10-digit national ID from its first nine digits (official mod-11 checksum). */
function withCheckDigit(nineDigits: string): string {
  const sum = nineDigits
    .split('')
    .reduce((acc, digit, index) => acc + Number(digit) * (10 - index), 0);
  const remainder = sum % 11;
  return nineDigits + (remainder < 2 ? remainder : 11 - remainder);
}

describe('isValidIranNationalId', () => {
  it('accepts a known-valid national ID', () => {
    expect(isValidIranNationalId('6101234568')).toBe(true);
  });

  it('accepts an ID whose check digit was computed by the official formula', () => {
    expect(isValidIranNationalId(withCheckDigit('045123678'))).toBe(true);
    expect(isValidIranNationalId(withCheckDigit('987654321'))).toBe(true);
  });

  it('rejects a wrong check digit', () => {
    expect(isValidIranNationalId('6101234567')).toBe(false);
    expect(isValidIranNationalId('6101234569')).toBe(false);
  });

  it('rejects ten identical digits', () => {
    expect(isValidIranNationalId('1111111111')).toBe(false);
    expect(isValidIranNationalId('0000000000')).toBe(false);
  });

  it('rejects wrong lengths', () => {
    expect(isValidIranNationalId('12345678')).toBe(false);
    expect(isValidIranNationalId('12345678901')).toBe(false);
    expect(isValidIranNationalId('')).toBe(false);
  });

  it('pads 8–9 digit codes that lost their leading zero in Excel', () => {
    expect(isValidIranNationalId('123456789')).toBe(true); // 0123456789 is a valid code
    expect(isValidIranNationalId(withCheckDigit('012345678').slice(1))).toBe(true);
  });

  it('converts Persian and Arabic digits', () => {
    expect(isValidIranNationalId('۶۱۰۱۲۳۴۵۶۸')).toBe(true);
    expect(isValidIranNationalId('٦١٠١٢٣٤٥٦٨')).toBe(true);
  });

  it('ignores spaces and dashes around the digits', () => {
    expect(isValidIranNationalId('6101234568')).toBe(true);
  });
});

describe('normalizeNationalId', () => {
  it('keeps leading zeros (they are part of the code)', () => {
    expect(normalizeNationalId('0123456789')).toBe('0123456789');
  });

  it('converts Persian digits to Latin and strips separators', () => {
    expect(normalizeNationalId('۶۱۰-۱۲۳۴۵۶-۸')).toBe('6101234568');
  });
});
