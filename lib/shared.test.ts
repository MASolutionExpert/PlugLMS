import { normalizePhone, displayPhone, isValidIranMobile, formatPresenceDuration } from './shared';

describe('formatPresenceDuration', () => {
  it('formats seconds only', () => {
    expect(formatPresenceDuration(45)).toBe('45 ثانیه');
    expect(formatPresenceDuration(0)).toBe('0 ثانیه');
  });

  it('formats minutes and seconds', () => {
    expect(formatPresenceDuration(1385)).toBe('23 دقیقه و 5 ثانیه');
    expect(formatPresenceDuration(120)).toBe('2 دقیقه');
  });

  it('formats hours and minutes, dropping the seconds', () => {
    expect(formatPresenceDuration(4980)).toBe('1 ساعت و 23 دقیقه');
    expect(formatPresenceDuration(3600)).toBe('1 ساعت');
  });

  it('clamps negative input to zero', () => {
    expect(formatPresenceDuration(-5)).toBe('0 ثانیه');
  });
});

describe('normalizePhone', () => {
  it('normalizes a standard number with a leading zero', () => {
    expect(normalizePhone('09123456789')).toBe('9123456789');
  });
  it('normalizes a number with +98', () => {
    expect(normalizePhone('+989123456789')).toBe('9123456789');
  });
  it('normalizes a number with 0098', () => {
    expect(normalizePhone('00989123456789')).toBe('9123456789');
  });
  it('keeps a number already in the DB shape (no leading zero)', () => {
    expect(normalizePhone('9123456789')).toBe('9123456789');
  });
  it('converts Persian digits to Latin', () => {
    expect(normalizePhone('۰۹۱۲۳۴۵۶۷۸۹')).toBe('9123456789');
  });
  it('strips spaces and dashes', () => {
    expect(normalizePhone('0912 345 6789')).toBe('9123456789');
  });
});

describe('displayPhone', () => {
  it('renders with a leading zero', () => {
    expect(displayPhone('9123456789')).toBe('09123456789');
    expect(displayPhone('09123456789')).toBe('09123456789');
  });
});

describe('isValidIranMobile', () => {
  it('accepts a valid number', () => {
    expect(isValidIranMobile('09123456789')).toBe(true);
    expect(isValidIranMobile('+989123456789')).toBe(true);
  });
  it('rejects an invalid number', () => {
    expect(isValidIranMobile('0912345')).toBe(false);
    expect(isValidIranMobile('1234567890')).toBe(false);
  });
});
