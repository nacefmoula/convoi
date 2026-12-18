import { OmitType, PartialType } from '@nestjs/swagger';
import { MissionStatus } from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { applyDecorators } from '@nestjs/common';
import { PaginationDto } from '../../common/pagination.dto';
import { Optional } from '../../common/validation';

/** Date et heure avec fuseau, pour éviter toute ambiguïté. */
const IsInstant = () =>
  applyDecorators(
    IsISO8601({ strict: true }),
    Matches(/T.+(Z|[+-]\d{2}:\d{2})$/, { message: '$property doit contenir l’heure et le fuseau' }),
  );

const Text = () => applyDecorators(IsString(), IsNotEmpty(), MaxLength(200));

/** Numéro à composer : chiffres, espaces, points, tirets, parenthèses, « + » en tête. */
const Phone = () => applyDecorators(Matches(/^\+?[0-9 ().-]{6,20}$/, { message: '$property : numéro de téléphone invalide' }), IsString());

/** Transport prévu : valeurs du bureau, ou reprises d'un calcul de trajet (`costCalculationId`). */
export class PlannedTransportDto {
  /** Km totaux, aller et retour à vide compris. */
  @IsOptional() @IsInt() @Min(0) @Max(20_000)
  plannedKm?: number;

  /** Jours mobilisés (camion et conducteur). */
  @IsOptional() @IsInt() @Min(0) @Max(60)
  plannedDays?: number;

  /** Péages et frais spécifiques, en centimes. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000)
  plannedTollsCents?: number;

  /** Calcul de trajet dont on reprend km, jours et péages (sauf ceux saisis ici). */
  @IsOptional() @IsUUID()
  costCalculationId?: string;
}

/** Correction au bureau, à tout moment : prévu, réel (figé à la livraison), camion et remorque. `null` efface la valeur. */
export class MissionTransportDto {
  @IsOptional() @IsInt() @Min(0) @Max(20_000) plannedKm?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(60) plannedDays?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000) plannedTollsCents?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(20_000) actualKm?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(60) actualDays?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000) actualTollsCents?: number | null;
  @IsOptional() @IsUUID() truckId?: string | null;
  @IsOptional() @IsUUID() trailerId?: string | null;
}

export class CreateMissionDto extends PlannedTransportDto {
  @IsUUID()
  clientId: string;

  /** Sans conducteur, la mission reste « à affecter ». */
  @IsOptional() @IsUUID()
  driverId?: string;

  @Text() pickupAddress: string;
  @Text() pickupCity: string;

  /** @example 2026-12-16T08:00:00+01:00 */
  @IsInstant()
  pickupAt: string;

  @IsOptional() @IsString() @MaxLength(100)
  pickupContactName?: string;

  @IsOptional() @Phone()
  pickupContactPhone?: string;

  @Text() deliveryAddress: string;
  @Text() deliveryCity: string;

  @IsInstant()
  deliveryAt: string;

  @IsOptional() @IsString() @MaxLength(100)
  deliveryContactName?: string;

  @IsOptional() @Phone()
  deliveryContactPhone?: string;

  @IsOptional() @IsString() @MaxLength(200)
  goods?: string;

  @IsOptional() @IsInt() @Min(0) @Max(60_000)
  weightKg?: number;

  @IsOptional() @IsString() @MaxLength(1000)
  instructions?: string;
}

// Le conducteur se change par /assign
export class UpdateMissionDto extends PartialType(OmitType(CreateMissionDto, ['driverId']), { skipNullProperties: false }) {
  @Optional() @IsIn(['CANCELLED'])
  status?: 'CANCELLED';
}

export class AssignMissionDto {
  /** null : remet la mission « à affecter ». */
  @IsOptional() @IsUUID()
  driverId?: string | null;
}

export class ListMissionsDto extends PaginationDto {
  @IsOptional() @IsEnum(MissionStatus)
  status?: MissionStatus;

  @IsOptional() @IsUUID()
  driverId?: string;

  @IsOptional() @IsUUID()
  clientId?: string;
}
