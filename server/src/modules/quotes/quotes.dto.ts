import { IntersectionType, OmitType, PartialType } from '@nestjs/swagger';
import { QuoteStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayNotEmpty, IsArray, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { RequestIdDto, SeenAtDto } from '../../common/resend';
import { IsDay, Optional } from '../../common/validation';
import { LineDto } from '../billing/lines.dto';

/** Ligne de devis : peut être reliée à un calcul de trajet (prix de revient, jamais montré au client). */
export class QuoteLineDto extends LineDto {
  @IsOptional() @IsUUID()
  costCalculationId?: string | null;
}

export class CreateQuoteDto extends RequestIdDto {
  @IsUUID()
  clientId: string;

  /** Par défaut : 30 jours après la date du devis. */
  @Optional() @IsDay()
  validUntil?: string;

  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string | null;

  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => QuoteLineDto)
  lines: QuoteLineDto[];
}

/** Brouillon uniquement. `lines`, si présent, remplace toutes les lignes. */
export class UpdateQuoteDto extends IntersectionType(PartialType(OmitType(CreateQuoteDto, ['requestId'] as const), { skipNullProperties: false }), SeenAtDto) {}

export class QuoteStatusDto {
  @IsIn(['SENT', 'ACCEPTED', 'REFUSED'])
  status: 'SENT' | 'ACCEPTED' | 'REFUSED';
}

export class QuoteMissionsDto {
  @IsUUID()
  clientId: string;
}

export class ListQuotesDto extends PaginationDto {
  @IsOptional() @IsEnum(QuoteStatus)
  status?: QuoteStatus;

  @IsOptional() @IsUUID()
  clientId?: string;
}
