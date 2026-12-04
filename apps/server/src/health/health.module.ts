import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { PlugnmeetModule } from '../plugnmeet/plugnmeet.module';

@Module({
  imports: [PlugnmeetModule],
  controllers: [HealthController],
})
export class HealthModule {}
