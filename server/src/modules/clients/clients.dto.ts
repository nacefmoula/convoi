import { OmitType, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { EmptyAsNull, IsDay, Optional } from '../../common/validation';
import { WithFileDto } from '../files/upload';

/** Retire les espaces ; un champ vide est effacé. */
const Compact = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s/g, '').toUpperCase() || null : value));

export class CreateClientDto {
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

  /** Délai de paiement, en jours après la date de facture. */
  @Optional() @IsInt() @Min(0) @Max(90)
  paymentTermsDays?: number;
}

export class UpdateClientDto extends PartialType(CreateClientDto, { skipNullProperties: false }) {
  @Optional() @IsBoolean()
  isActive?: boolean;
}

export class ListClientsDto {
  /** Cherche dans le nom et la ville. */
  @IsOptional() @IsString() @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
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
  @IsOptional() @IsInt() @Min(0) @Max(90)
  paymentTermsDays?: number | null;
}

export class UpdateContractDto extends PartialType(OmitType(CreateContractDto, ['clientId']), { skipNullProperties: false }) {}
