import { OmitType, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { RequestIdDto } from '../../common/resend';
import { EmptyAsNull, FromText, IsDay, Optional, ToBoolean } from '../../common/validation';
import { WithFileDto } from '../files/upload';

/** Transport routier de marchandises : 30 jours au plus après l'émission (Code de commerce, L441-11 II 5°). */
const MAX_PAYMENT_DAYS = 30;
const TOO_LONG = { message: `Le délai de paiement est de ${MAX_PAYMENT_DAYS} jours maximum (transport routier de marchandises)` };

/** Retire les espaces ; un champ vide est effacé. */
const Compact = () =>
  FromText((text) => text.replace(/\s/g, '').toUpperCase() || null);

export class CreateClientDto extends RequestIdDto {
  @IsString() @IsNotEmpty() @MaxLength(200)
  name: string;

  /** @example 73282932000074 */
  @Compact() @IsOptional() @Matches(/^\d{14}$/, { message: 'Le SIRET contient 14 chiffres' })
  siret?: string | null;

  /** @example FR44732829320 */
  @Compact() @IsOptional() @Matches(/^[A-Z]{2}[A-Z0-9]{2,13}$/, { message: 'Numéro de TVA invalide' })
  vatNumber?: string | null;

  @IsString() @IsNotEmpty() @MaxLength(200)
  address: string;

  @IsString() @IsNotEmpty() @MaxLength(12)
  postalCode: string;

  @IsString() @IsNotEmpty() @MaxLength(100)
  city: string;

  /** Code pays à 2 lettres. */
  @Optional() @Matches(/^[A-Z]{2}$/)
  country?: string;

  @IsOptional() @IsString() @MaxLength(100)
  contactName?: string | null;

  @EmptyAsNull() @IsOptional() @IsEmail()
  email?: string | null;

  @IsOptional() @IsString() @MaxLength(30)
  phone?: string | null;

  /** Délai de paiement, en jours après la date de facture (30 au plus). */
  @Optional() @IsInt() @Min(0) @Max(MAX_PAYMENT_DAYS, TOO_LONG)
  paymentTermsDays?: number;
}

export class UpdateClientDto extends PartialType(OmitType(CreateClientDto, ['requestId'] as const), { skipNullProperties: false }) {
  @Optional() @IsBoolean()
  isActive?: boolean;
}

export class ListClientsDto {
  /** Cherche dans le nom et la ville. */
  @IsOptional() @IsString() @MaxLength(100)
  search?: string;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  includeInactive?: boolean;
}

/** Formulaire multipart : la copie du contrat est facultative (champ « file »). */
export class CreateContractDto extends WithFileDto {
  /** @example CT-2026-04 */
  @IsString() @IsNotEmpty() @MaxLength(40)
  number: string;

  @IsUUID()
  clientId: string;

  @EmptyAsNull() @IsOptional() @IsString() @MaxLength(200)
  label?: string | null;

  @IsDay()
  startDate: string;

  @EmptyAsNull() @IsOptional() @IsDay()
  endDate?: string | null;

  /** Remplace le délai de paiement du client ; vide = délai du client. */
  @Transform(({ value }) => (value === '' || value === null ? null : value === undefined ? undefined : Number(value)))
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAYMENT_DAYS, TOO_LONG)
  paymentTermsDays?: number | null;
}

export class UpdateContractDto extends PartialType(OmitType(CreateContractDto, ['clientId']), { skipNullProperties: false }) {}
