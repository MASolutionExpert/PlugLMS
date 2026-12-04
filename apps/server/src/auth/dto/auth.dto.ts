import { IsOptional, IsString, Length, Matches } from 'class-validator';

/** درخواست ارسال کد تأیید */
export class RequestOtpDto {
  @IsString()
  @Length(10, 16)
  phone!: string;
}

/** تأیید کد پیامکی */
export class VerifyOtpDto {
  @IsString()
  @Length(10, 16)
  phone!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'کد تأیید باید ۶ رقم باشد' })
  code!: string;
}

/** ورود اپراتور/سوپر ادمین */
export class LoginPasswordDto {
  @IsString()
  @Length(3, 64)
  username!: string;

  @IsString()
  @Length(6, 128)
  password!: string;
}

/** تازه‌سازی توکن */
export class RefreshDto {
  @IsString()
  refreshToken!: string;
}
