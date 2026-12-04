import { SmsService } from './sms.service';
import { ConsoleSmsProvider } from './console.provider';

describe('SmsService', () => {
  it('defaults to the console driver', () => {
    process.env.SMS_PROVIDER = 'console';
    const svc = new SmsService();
    svc.onModuleInit();
    const res = svc.sendOtp('09123456789', '123456');
    expect(res).resolves.toMatchObject({ success: true });
  });

  it('falls back to the console driver when building the Kavenegar driver without a key', () => {
    delete process.env.KAVENEGAR_API_KEY;
    const svc = new SmsService();
    const p = svc.buildProvider('kavenegar');
    expect(p).toBeInstanceOf(ConsoleSmsProvider);
  });

  it('setProvider re-selects the driver', () => {
    const svc = new SmsService();
    svc.setProvider('console');
    expect(svc.send('0912', 'سلام')).resolves.toMatchObject({ success: true });
  });
});
