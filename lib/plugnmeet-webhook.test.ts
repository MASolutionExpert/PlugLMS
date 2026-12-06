import { sign } from 'jsonwebtoken';
import { createHash } from 'crypto';
import { plugnmeet } from '@/lib/plugnmeet';

const API_KEY = 'test-api-key';
const API_SECRET = 'test-api-secret';
const BODY = JSON.stringify({ event: 'participant_joined', room: { room_id: 'room-1' } });

/**
 * Mirror of PlugNmeet's outbound webhook signer (plugnmeet-protocol/webhook/notifier.go):
 * an HS256 JWT signed with the API secret, issuer = API key, claim sha256 = base64(sha256(body)).
 */
function signWebhook(body: string, digest: 'base64' | 'hex'): string {
  const hash = createHash('sha256').update(body, 'utf8').digest(digest);
  return sign({ sha256: hash }, API_SECRET, {
    algorithm: 'HS256',
    issuer: API_KEY,
    expiresIn: '5m',
  });
}

describe('PlugNmeet webhook signature verification', () => {
  beforeAll(() => {
    plugnmeet.configure({ baseUrl: 'https://pnm.example.com', apiKey: API_KEY, apiSecret: API_SECRET });
  });

  it('accepts a correctly signed token (base64 digest, the shipped Go scheme)', () => {
    expect(plugnmeet.verifyWebhookSignature(BODY, signWebhook(BODY, 'base64'))).toBe(true);
  });

  it('accepts a correctly signed token (hex digest, the docs sample variant)', () => {
    expect(plugnmeet.verifyWebhookSignature(BODY, signWebhook(BODY, 'hex'))).toBe(true);
  });

  it('rejects a token signed with the wrong secret', () => {
    const hash = createHash('sha256').update(BODY, 'utf8').digest('base64');
    const forged = sign({ sha256: hash }, 'wrong-secret', { algorithm: 'HS256', issuer: API_KEY, expiresIn: '5m' });
    expect(plugnmeet.verifyWebhookSignature(BODY, forged)).toBe(false);
  });

  it('rejects a token whose sha256 claim does not match the actual body', () => {
    const tamperedBody = BODY.replace('room-1', 'room-2');
    const hash = createHash('sha256').update(BODY, 'utf8').digest('base64');
    const token = sign({ sha256: hash }, API_SECRET, { algorithm: 'HS256', issuer: API_KEY, expiresIn: '5m' });
    // body changed but token still claims the original body's hash -> must not verify.
    expect(plugnmeet.verifyWebhookSignature(tamperedBody, token)).toBe(false);
  });

  it('rejects an empty or missing token', () => {
    expect(plugnmeet.verifyWebhookSignature(BODY, '')).toBe(false);
  });
});
