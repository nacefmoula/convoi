import { VehicleDocumentType, VehicleStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PartialType } from '@nestjs/swagger';
import { PaginationDto } from '../../common/pagination.dto';
import { EmptyAsNull, IsDay, Optional } from '../../common/validation';
import { WithFileDto } from '../files/upload';

/** Codes et immatriculations toujours en majuscules. */
const Upper = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value));

class CreateVehicleDto {
  /** Numéro de parc, ex. T-4521 ou R-1180. */
  @Upper() @IsString() @IsNotEmpty() @MaxLength(20)
  code: string;

  @Upper() @IsString() @IsNotEmpty() @MaxLength(20)
  plate: string;

  @IsOptional() @IsString() @MaxLength(30)
  vin?: string;

  @IsOptional() @IsDay()
  firstRegisteredAt?: string;

  @IsOptional() @IsDay()
  nextMaintenanceAt?: string;

  @IsOptional() @IsEnum(VehicleStatus)
  status?: VehicleStatus;
}

export class CreateTruckDto extends CreateVehicleDto {
  @IsString() @IsNotEmpty() @MaxLength(60)
  brand: string;

  @IsString() @IsNotEmpty() @MaxLength(60)
  model: string;

  @IsOptional() @IsInt() @Min(0)
  mileageKm?: number;

  @IsOptional() @IsInt() @Min(0)
  nextMaintenanceKm?: number;
}

export class CreateTrailerDto extends CreateVehicleDto {
  /** Tautliner, frigo, benne... */
  @IsString() @IsNotEmpty() @MaxLength(60)
  kind: string;

  @IsOptional() @IsString() @MaxLength(60)
  brand?: string;

  /** Longueur utile du plancher, en mètres (13,60 par défaut pour une semi). */
  @Optional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(30)
  usefulLengthM?: number;
}

// skipNullProperties: false => un champ obligatoire ne peut pas être mis à null
export class UpdateTruckDto extends PartialType(CreateTruckDto, { skipNullProperties: false }) {}
export class UpdateTrailerDto extends PartialType(CreateTrailerDto, { skipNullProperties: false }) {}

export class ListVehiclesDto extends PaginationDto {
  @IsOptional() @IsEnum(VehicleStatus)
  status?: VehicleStatus;

  @IsOptional() @IsString() @MaxLength(40)
  q?: string;
}

export class UpdateVehicleDocumentDto extends WithFileDto {
  @IsOptional() @IsString() @MaxLength(60)
  number?: string;

  @EmptyAsNull() @IsOptional() @IsDay()
  expiresAt?: string;
}

export class CreateVehicleDocumentDto extends UpdateVehicleDocumentDto {
  @IsEnum(VehicleDocumentType)
  type: VehicleDocumentType;
}
