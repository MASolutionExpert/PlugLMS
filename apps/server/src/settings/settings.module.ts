import { Module } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';
import { PlugnmeetModule } from '../plugnmeet/plugnmeet.module';
import { SmsModule } from '../sms/sms.module';

@Module({
  imports: [PlugnmeetModule, SmsModule],
  providers: [SettingsService],
  controllers: [SettingsController],
  exports: [SettingsService],
})
export class SettingsModule {}
