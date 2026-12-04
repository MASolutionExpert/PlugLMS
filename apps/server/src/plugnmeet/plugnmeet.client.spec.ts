import { PlugnmeetClient } from './plugnmeet.client';
import { createHmac } from 'crypto';

describe('PlugnmeetClient', () => {
  it('امضای درخواست HMAC-SHA256 از بدنه خام با Secret تولید می‌کند', () => {
    const client = new PlugnmeetClient();
    const secret = 'my-secret';
    const body = { room_id: 'test-room' };
    const raw = JSON.stringify(body);
    const expected = createHmac('sha256', secret).update(raw).digest('hex');
    expect(client.sign(body, secret)).toBe(expected);
  });

  it('امضای رشته و آبجکت یکسان است', () => {
    const client = new PlugnmeetClient();
    const raw = '{"room_id":"x"}';
    expect(client.sign(raw, 's')).toBe(client.sign({ room_id: 'x' }, 's'));
  });

  it('قبل از پیکربندی، post خطا می‌دهد', async () => {
    const client = new PlugnmeetClient();
    await expect(client.post('/auth/room/isRoomActive', {})).rejects.toThrow(
      'اتصال PlugNmeet پیکربندی نشده است',
    );
  });

  it('isConfigured بعد از configure صحیح است', () => {
    const client = new PlugnmeetClient();
    expect(client.isConfigured()).toBe(false);
    client.configure({ baseUrl: 'https://plug.example.com', apiKey: 'k', apiSecret: 's' });
    expect(client.isConfigured()).toBe(true);
  });
});
