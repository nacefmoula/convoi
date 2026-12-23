import { ApiProperty, IntersectionType, OmitType, PartialType } from '@nestjs/swagger';
import { ChargePayment } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { Allow, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { EmptyAsNull, IsDay, Optional, ToBoolean } from '../../common/validation';

const Trimmed = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

/** Formulaire multipart ; justificatif facultatif dans « file » (JPEG, PNG ou PDF). Montants en centimes. */
export class CreateChargeDto {
  @IsDay()
  spentOn: string;

  @IsUUID()
  natureId: string;

  @Trimmed() @IsString() @IsNotEmpty() @MaxLength(120)
  supplier: string;

  /** Montant TTC, en centimes. */
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000_000)
  amountTtcCents: number;

  /** TVA du justificatif, en centimes, si elle est connue. */
  @EmptyAsNull() @IsOptional() @Transform(({ value }) => (value === null ? null : Number(value))) @IsInt() @Min(0) @Max(100_000_000)
  vatCents?: number | null;

  @IsEnum(ChargePayment)
  payment: ChargePayment;

  /** Qui a payé : la société, le dirigeant, une personne. */
  @Trimmed() @IsString() @IsNotEmpty() @MaxLength(80)
  paidBy: string;

  @EmptyAsNull() @IsOptional() @IsString() @MaxLength(500)
  comment?: string | null;

  /** Vrai : la personne a vu l'avertissement de doublon et confirme qu'il s'agit d'une autre dépense. */
  @Optional() @ToBoolean() @IsBoolean()
  confirmDuplicate?: boolean;

  /** Identifiant choisi par l'écran : renvoyer la même charge ne la crée pas deux fois. */
  @IsOptional() @IsUUID()
  requestId?: string;

  @Allow() @ApiProperty({ type: 'string', format: 'binary', required: false })
  file?: unknown;
}

/** Seuls les champs envoyés changent. Un nouveau justificatif remplace le précédent. */
export class UpdateChargeDto extends PartialType(OmitType(CreateChargeDto, ['requestId'] as const), { skipNullProperties: false }) {}

export class ChargeFiltersDto {
  /** Du (inclus). */
  @Optional() @IsDay()
  from?: string;

  /** Au (inclus). */
  @Optional() @IsDay()
  to?: string;

  @IsOptional() @IsUUID()
  natureId?: string;

  @Optional() @IsEnum(ChargePayment)
  payment?: ChargePayment;

  /** Fournisseur, commentaire ou personne qui a payé. */
  @IsOptional() @IsString() @MaxLength(80)
  q?: string;

  /** Charges en cours par défaut ; CANCELLED : annulées ; ALL : toutes. */
  @Optional() @IsIn(['ACTIVE', 'CANCELLED', 'ALL'])
  status?: 'ACTIVE' | 'CANCELLED' | 'ALL';

  /** À vérifier : sans justificatif, doublon probable, ou les deux. */
  @Optional() @IsIn(['NO_RECEIPT', 'DUPLICATE', 'ANY'])
  check?: 'NO_RECEIPT' | 'DUPLICATE' | 'ANY';
}

export class ListChargesDto extends IntersectionType(ChargeFiltersDto, PaginationDto) {}

export class ChargeTotalsDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100)
  year: number;
}

export class CancelChargeDto {
  @Trimmed() @IsString() @IsNotEmpty() @MaxLength(300)
  reason: string;
}

export class CreateNatureDto {
  @Trimmed() @IsString() @IsNotEmpty() @MaxLength(40)
  label: string;

  /** Déjà comprise dans les frais de structure : suivie, mais pas recomptée dans le résultat de gestion. */
  @Optional() @IsBoolean()
  inStructure: boolean = true;
}

export class UpdateNatureDto {
  @Optional() @Trimmed() @IsString() @IsNotEmpty() @MaxLength(40)
  label?: string;

  @Optional() @IsBoolean()
  active?: boolean;

  @Optional() @IsBoolean()
  inStructure?: boolean;
}
