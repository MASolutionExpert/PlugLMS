import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { CurrentUser } from '../rbac/current-user.decorator';
import { LoginPasswordDto, RefreshDto, RequestOtpDto, VerifyOtpDto } from './dto/auth.dto';
import { JwtPayload } from '@pluglms/shared';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Send an SMS verification code (participant) */
  @Post('otp/request')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  requestOtp(@Body() dto: RequestOtpDto) {
    return this.auth.requestOtp(dto.phone);
  }

  /** Verify the code and log in */
  @Post('otp/verify')
  @HttpCode(200)
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.auth.verifyOtp(dto.phone, dto.code);
  }

  /** Operator / super admin login */
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginPasswordDto) {
    return this.auth.loginWithPassword(dto.username, dto.password);
  }

  /** Refresh the access token */
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  /** Logout */
  @Post('logout')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  logout(@CurrentUser() user: JwtPayload, @Body() dto: RefreshDto) {
    return this.auth.logout(dto.refreshToken, user.sub);
  }

  /** Current user info */
  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: JwtPayload) {
    return user;
  }
}
