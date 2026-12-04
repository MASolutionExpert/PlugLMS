import { Body, Controller, Get, Post, Put, UseGuards } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { CurrentUser } from '../rbac/current-user.decorator';
import { JwtPayload } from '@pluglms/shared';
import { SavePlugnmeetDto, SetSettingDto } from './dto/settings.dto';

@Controller('settings')
@UseGuards(JwtAuthGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RequirePermissions('settings.manage')
  getAll() {
    return this.settings.getAll();
  }

  @Put(':key')
  @RequirePermissions('settings.manage')
  set(@Body('key') key: string, @Body() dto: SetSettingDto, @CurrentUser() actor: JwtPayload) {
    return this.settings.set(key, dto.value, actor.sub);
  }

  /** Save and connection-test PlugNmeet */
  @Post('plugnmeet/save-test')
  @RequirePermissions('settings.manage')
  savePlugnmeet(@Body() dto: SavePlugnmeetDto, @CurrentUser() actor: JwtPayload) {
    return this.settings.savePlugnmeet(dto, actor.sub);
  }

  /** Connection test using stored settings */
  @Post('plugnmeet/test')
  @RequirePermissions('settings.manage')
  testSaved(@CurrentUser() actor: JwtPayload) {
    return this.settings.testSavedPlugnmeet(actor.sub);
  }
}
