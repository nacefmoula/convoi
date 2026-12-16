import { PartialType } from '@nestjs/swagger';
import { QuoteStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayNotEmpty, IsArray, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { IsDay, Optional } from '../../common/validation';
import { LineDto } from '../billing/lines.dto';

export class CreateQuoteDto {
  @IsUUID()
  clientId: string;

  /** Par défaut : 30 jours après la date du devis. */
  @Optional() @IsDay()
  validUntil?: string;

  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string | null;

  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LineDto)
  lines: LineDto[];
}

/** Brouillon uniquement. `lines`, si présent, remplace toutes les lignes. */
export class UpdateQuoteDto extends PartialType(CreateQuoteDto, { skipNullProperties: false }) {}

export class QuoteStatusDto {
  @IsIn(['SENT', 'ACCEPTED', 'REFUSED'])
  status: 'SENT' | 'ACCEPTED' | 'REFUSED';
}

export class ListQuotesDto extends PaginationDto {
  @IsOptional() @IsEnum(QuoteStatus)
  status?: QuoteStatus;

  @IsOptional() @IsUUID()
  clientId?: string;
}
