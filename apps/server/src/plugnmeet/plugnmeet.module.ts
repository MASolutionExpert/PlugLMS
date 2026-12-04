import { Global, Module } from '@nestjs/common';
import { PlugnmeetClient } from './plugnmeet.client';
import { PlugnmeetService } from './plugnmeet.service';

@Global()
@Module({
  providers: [PlugnmeetClient, PlugnmeetService],
  exports: [PlugnmeetClient, PlugnmeetService],
})
export class PlugnmeetModule {}
