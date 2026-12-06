import { redactMeta } from '@/lib/audit-list';

describe('audit meta redaction', () => {
  it('strips known credential keys case-insensitively', () => {
    const redacted = redactMeta({
      phone: '09123456789',
      password: 'hunter2',
      apiKey: 'k-123',
      apiSecret: 's-456',
      codeHash: 'cafebabe',
    });
    expect(redacted).toEqual({ phone: '09123456789' });
  });

  it('strips suffixed credential keys (tokenHash, secretNote)', () => {
    const redacted = redactMeta({ tokenHash: 'deadbeef', secretNote: 'internal-only', threshold: 3 });
    expect(redacted).toEqual({ threshold: 3 });
  });

  it('keeps unrelated operational values', () => {
    const redacted = redactMeta({ userId: 7, forum: null, count: 3 });
    expect(redacted).toEqual({ userId: 7, forum: null, count: 3 });
  });

  it('returns null for non-object payloads', () => {
    expect(redactMeta(null)).toBeNull();
    expect(redactMeta('token')).toBeNull();
    expect(redactMeta([1, 2])).toBeNull();
  });

  it('returns an empty object for an empty meta blob', () => {
    expect(redactMeta({})).toEqual({});
  });
});
