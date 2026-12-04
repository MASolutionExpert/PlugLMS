import { SmsService } from './sms.service';
import { ConsoleSmsProvider } from './console.provider';

describe('SmsService', () => {
  it('پیش‌فرض درایور کنسول است', () => {
    process.env.SMS_PROVIDER = 'console';
    const svc = new SmsService();
    svc.onModuleInit();
    const res = svc.sendOtp('09123456789', '123456');
    expect(res).resolves.toMatchObject({ success: true });
  });

  it('ساخت درایور کاوه‌نگار بدون کلید به کنسول فال‌بک می‌کند', () => {
    delete process.env.KAVENEGAR_API_KEY;
    const svc = new SmsService();
    const p = svc.buildProvider('kavenegar');
    expect(p).toBeInstanceOf(ConsoleSmsProvider);
  });

  it('setProvider درایور را بازتنظیم می‌کند', () => {
    const svc = new SmsService();
    svc.setProvider('console');
    expect(svc.send('0912', 'سلام')).resolves.toMatchObject({ success: true });
  });
});
