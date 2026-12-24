import { IntersectionType, OmitType, PartialType } from '@nestjs/swagger';
import { InvoiceStatus, InvoiceType, PaymentStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max,
  MaxLength, Min, ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { RequestIdDto, SeenAtDto } from '../../common/resend';
import { IsDay, Optional } from '../../common/validation';
import { LineDto } from '../billing/lines.dto';

export class InvoiceLineDto extends LineDto {
  /** Lettre de voiture facturée par cette ligne : ses scans seront joints au PDF. */
  @IsOptional() @IsUUID()
  waybillId?: string | null;
}

export class CreateInvoiceDto extends RequestIdDto {
  @IsUUID()
  clientId: string;

  @IsOptional() @IsUUID()
  contractId?: string | null;

  /** Mention obligatoire si une ligne est à 0 % de TVA. */
  @IsOptional() @IsString() @MaxLength(300)
  vatExemptionNote?: string | null;

  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => InvoiceLineDto)
  lines: InvoiceLineDto[];
}

/** Brouillon uniquement. `lines`, si présent, remplace toutes les lignes. */
export class UpdateInvoiceDto extends IntersectionType(PartialType(OmitType(CreateInvoiceDto, ['requestId'] as const), { skipNullProperties: false }), SeenAtDto) {}

export class FromWaybillsDto {
  /** Lettres affectées au même client et non facturées. */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(100) @ArrayUnique() @IsUUID(undefined, { each: true })
  waybillIds: string[];
}

export class CreditNoteDto extends RequestIdDto {
  /** Motif, imprimé sur l'avoir. */
  @IsString() @IsNotEmpty() @MaxLength(300)
  reason: string;

  /** Sans lignes : avoir total, qui reprend toutes les lignes de la facture. */
  @IsOptional() @IsArray() @ArrayNotEmpty() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LineDto)
  lines?: LineDto[];
}

export class CreatePaymentDto extends RequestIdDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(9_999_999_999)
  amount: number;

  @IsDay()
  paidOn: string;

  /** @example Virement */
  @IsOptional() @IsString() @MaxLength(50)
  method?: string;

  @IsOptional() @IsString() @MaxLength(100)
  reference?: string;

  /** Remboursement d'un trop-perçu au client. */
  @Optional() @IsBoolean()
  refund?: boolean;

  /** Le client a payé plus que le reste dû : enregistré tel quel, l'écart devient un trop-perçu à rembourser. */
  @Optional() @IsBoolean()
  confirmOverpayment?: boolean;
}

export class ListInvoicesDto extends PaginationDto {
  @IsOptional() @IsEnum(InvoiceType)
  type?: InvoiceType;

  @IsOptional() @IsEnum(InvoiceStatus)
  status?: InvoiceStatus;

  @IsOptional() @IsEnum(PaymentStatus)
  paymentStatus?: PaymentStatus;

  @IsOptional() @IsUUID()
  clientId?: string;

  /** Numéro ou nom du client. */
  @IsOptional() @IsString() @MaxLength(100)
  q?: string;
}
