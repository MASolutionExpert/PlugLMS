import { IsArray, IsBoolean, IsOptional, IsString, Length } from 'class-validator';

export class CreateUserDto {
  @IsString()
  @Length(1, 128)
  fullName!: string;

  @IsString()
  @Length(10, 16)
  phone!: string;

  @IsArray()
  @IsString({ each: true })
  roleNames!: string[];

  @IsOptional()
  @IsString()
  @Length(3, 64)
  username?: string;

  @IsOptional()
  @IsString()
  @Length(6, 128)
  password?: string;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @Length(1, 128)
  fullName?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  roleNames?: string[];

  @IsOptional()
  @IsString()
  @Length(3, 64)
  username?: string;

  @IsOptional()
  @IsString()
  @Length(6, 128)
  password?: string;
}
