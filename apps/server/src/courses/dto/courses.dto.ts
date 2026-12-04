import { IsArray, IsBoolean, IsInt, IsOptional, IsPositive, IsString, Length, Max, Min } from 'class-validator';

export class CreateCourseDto {
  @IsString()
  @Length(1, 256)
  title!: string;

  @IsOptional()
  @IsString()
  @Length(0, 4000)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(10000)
  maxParticipants?: number;

  @IsOptional()
  @IsString()
  startsAt?: string; // ISO date-time; optional

  @IsOptional()
  @IsString()
  endsAt?: string;
}

export class UpdateCourseDto {
  @IsOptional()
  @IsString()
  @Length(1, 256)
  title?: string;

  @IsOptional()
  @IsString()
  @Length(0, 4000)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(10000)
  maxParticipants?: number;

  @IsOptional()
  @IsString()
  startsAt?: string;

  @IsOptional()
  @IsString()
  endsAt?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/** Add participants by phone: single, comma/newline separated, or an array. */
export class AddParticipantsDto {
  @IsOptional()
  @IsString()
  phones?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  phoneList?: string[];
}

/** Participant requests their personal join link for a course by phone. */
export class RequestJoinLinkDto {
  @IsString()
  @Length(10, 16)
  phone!: string;
}
