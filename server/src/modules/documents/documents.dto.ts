import { DriverDocumentType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { EmptyAsNull, IsDay } from '../../common/validation';
import { WithFileDto } from '../files/upload';

export class UpdateDriverDocumentDto extends WithFileDto {
  @IsOptional() @IsString() @MaxLength(60)
  number?: string;

  @EmptyAsNull() @IsOptional() @IsDay()
  issuedAt?: string;

  /** Vide = sans échéance (ou « à planifier »). */
  @EmptyAsNull() @IsOptional() @IsDay()
  expiresAt?: string;
}

export class CreateDriverDocumentDto extends UpdateDriverDocumentDto {
  @IsEnum(DriverDocumentType)
  type: DriverDocumentType;
}

export class ExpiringDto {
  /** Échéance dans au plus N jours (les documents expirés sont toujours inclus). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(730)
  days: number = 90;
}
