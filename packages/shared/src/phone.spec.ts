import { normalizePhone, displayPhone, isValidIranMobile } from './phone';

describe('normalizePhone', () => {
  it('شماره استاندارد با صفر', () => {
    expect(normalizePhone('09123456789')).toBe('9123456789');
  });
  it('شماره با +98', () => {
    expect(normalizePhone('+989123456789')).toBe('9123456789');
  });
  it('شماره با 0098', () => {
    expect(normalizePhone('00989123456789')).toBe('9123456789');
  });
  it('شماره بدون صفر (شکل دیتابیس)', () => {
    expect(normalizePhone('9123456789')).toBe('9123456789');
  });
  it('ارقام فارسی', () => {
    expect(normalizePhone('۰۹۱۲۳۴۵۶۷۸۹')).toBe('9123456789');
  });
  it('حذف فاصله و خط تیره', () => {
    expect(normalizePhone('0912 345 6789')).toBe('9123456789');
  });
});

describe('displayPhone', () => {
  it('نمایش با صفر ابتدایی', () => {
    expect(displayPhone('9123456789')).toBe('09123456789');
    expect(displayPhone('09123456789')).toBe('09123456789');
  });
});

describe('isValidIranMobile', () => {
  it('شماره معتبر', () => {
    expect(isValidIranMobile('09123456789')).toBe(true);
    expect(isValidIranMobile('+989123456789')).toBe(true);
  });
  it('شماره نامعتبر', () => {
    expect(isValidIranMobile('0912345')).toBe(false);
    expect(isValidIranMobile('1234567890')).toBe(false);
  });
});
