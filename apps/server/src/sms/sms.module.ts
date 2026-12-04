import { Global, Module } from '@nestjs/common';
import { SmsService } from './sms.service';
import { ConsoleSmsProvider } from './console.provider';
import { KavenegarProvider } from './kavenegar.provider';

@Global()
@Module({
  providers: [SmsService, ConsoleSmsProvider, KavenegarProvider],
  exports: [SmsService],
})
export class SmsModule {}
