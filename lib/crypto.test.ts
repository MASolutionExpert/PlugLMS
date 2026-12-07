/**
 * The OTP pepper is the only thing that stands between a database dump and every 6-digit code in
 * it, so its contract is pinned here: there is no implicit fallback, a placeholder is refused, and
 * the stored hash is an HMAC-SHA-256 over the pepper (not a plain hash of the code).
 */

import { createHmac } from 'crypto';
import { OtpPepperConfigError, hashOtp, requireOtpPepper, verifyOtpHash } from './crypto';

const PEPPER = 'a-very-long-random-pepper-value';

describe('requireOtpPepper', () => {
  it('returns the configured pepper', () => {
    expect(requireOtpPepper({ OTP_PEPPER: PEPPER })).toBe(PEPPER);
  });

  it('refuses to run without a pepper', () => {
    expect(() => requireOtpPepper({})).toThrow(OtpPepperConfigError);
    expect(() => requireOtpPepper({ OTP_PEPPER: '   ' })).toThrow(OtpPepperConfigError);
  });

  it('refuses the placeholder from the sample environment file', () => {
    expect(() => requireOtpPepper({ OTP_PEPPER: 'CHANGE_ME_to_a_random_secret' })).toThrow(
      OtpPepperConfigError,
    );
  });

  it('refuses a pepper that is too short to be a secret', () => {
    expect(() => requireOtpPepper({ OTP_PEPPER: 'short' })).toThrow(OtpPepperConfigError);
  });
});

describe('hashOtp', () => {
  const original = process.env.OTP_PEPPER;

  beforeEach(() => {
    process.env.OTP_PEPPER = PEPPER;
  });

  afterAll(() => {
    if (original === undefined) delete process.env.OTP_PEPPER;
    else process.env.OTP_PEPPER = original;
  });

  it('is an HMAC-SHA-256 over the pepper, not a plain hash of the code', () => {
    const expected = createHmac('sha256', PEPPER).update('123456', 'utf8').digest('hex');
    expect(hashOtp('123456')).toBe(expected);
    expect(hashOtp('123456')).not.toBe(createHmac('sha256', '').update('123456', 'utf8').digest('hex'));
  });

  it('is deterministic for the same code and pepper', () => {
    expect(hashOtp('123456')).toBe(hashOtp('123456'));
    expect(hashOtp('123456')).not.toBe(hashOtp('654321'));
  });

  it('changes completely when the pepper changes', () => {
    const first = hashOtp('123456');
    process.env.OTP_PEPPER = 'another-very-long-random-pepper';
    expect(hashOtp('123456')).not.toBe(first);
  });
});

describe('verifyOtpHash', () => {
  const original = process.env.OTP_PEPPER;

  beforeEach(() => {
    process.env.OTP_PEPPER = PEPPER;
  });

  afterAll(() => {
    if (original === undefined) delete process.env.OTP_PEPPER;
    else process.env.OTP_PEPPER = original;
  });

  it('accepts the correct code', () => {
    expect(verifyOtpHash('123456', hashOtp('123456'))).toBe(true);
  });

  it('rejects a wrong code and a malformed stored hash', () => {
    expect(verifyOtpHash('123456', hashOtp('654321'))).toBe(false);
    expect(verifyOtpHash('123456', 'not-a-hash')).toBe(false);
    expect(verifyOtpHash('123456', '')).toBe(false);
  });
});
