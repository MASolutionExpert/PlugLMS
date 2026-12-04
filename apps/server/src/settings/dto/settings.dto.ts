import { IsOptional, IsString, Length } from 'class-validator';

export class SetSettingDto {
  @IsString()
  @Length(1, 512)
  value!: string;
}

export class SavePlugnmeetDto {
  @IsString()
  @Length(1, 256)
  baseUrl!: string;

  @IsString()
  @Length(1, 256)
  apiKey!: string;

  @IsOptional()
  @IsString()
  @Length(1, 256)
  apiSecret?: string;
}
