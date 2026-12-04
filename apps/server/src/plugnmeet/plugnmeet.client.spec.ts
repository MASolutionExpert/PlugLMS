import { PlugnmeetClient } from './plugnmeet.client';
import { createHmac } from 'crypto';

describe('PlugnmeetClient', () => {
  it('produces an HMAC-SHA256 request signature from the raw body with the Secret', () => {
    const client = new PlugnmeetClient();
    const secret = 'my-secret';
    const body = { room_id: 'test-room' };
    const raw = JSON.stringify(body);
    const expected = createHmac('sha256', secret).update(raw).digest('hex');
    expect(client.sign(body, secret)).toBe(expected);
  });

  it('signs a string and an object identically', () => {
    const client = new PlugnmeetClient();
    const raw = '{"room_id":"x"}';
    expect(client.sign(raw, 's')).toBe(client.sign({ room_id: 'x' }, 's'));
  });

  it('throws before it is configured on post', async () => {
    const client = new PlugnmeetClient();
    await expect(client.post('/auth/room/isRoomActive', {})).rejects.toThrow(
      'اتصال PlugNmeet پیکربندی نشده است',
    );
  });

  it('reports isConfigured correctly after configure', () => {
    const client = new PlugnmeetClient();
    expect(client.isConfigured()).toBe(false);
    client.configure({ baseUrl: 'https://plug.example.com', apiKey: 'k', apiSecret: 's' });
    expect(client.isConfigured()).toBe(true);
  });
});
