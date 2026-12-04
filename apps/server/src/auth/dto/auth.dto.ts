import { IsOptional, IsString, Length, Matches } from 'class-validator';

/** Request to send a verification code */
export class RequestOtpDto {
  @IsString()
  @Length(10, 16)
  phone!: string;
}

/** Verify the SMS code */
export class VerifyOtpDto {
  @IsString()
  @Length(10, 16)
  phone!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'کد تأیید باید ۶ رقم باشد' })
  code!: string;
}

/** Operator / super admin login */
export class LoginPasswordDto {
  @IsString()
  @Length(3, 64)
  username!: string;

  @IsString()
  @Length(6, 128)
  password!: string;
}

/** Refresh token */
export class RefreshDto {
  @IsString()
  refreshToken!: string;
}
