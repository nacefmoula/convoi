import { IntersectionType, OmitType, PartialType } from '@nestjs/swagger';
import { CostReturnMode, KmSource, MissionStatus } from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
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
import { RequestIdDto } from '../../common/resend';
import { Optional } from '../../common/validation';

/** Date et heure avec fuseau, pour éviter toute ambiguïté. */
const IsInstant = () =>
  applyDecorators(
    IsISO8601({ strict: true }),
    Matches(/T[\d:.,]+(Z|[+-]\d{2}:\d{2})$/, { message: '$property doit contenir l’heure et le fuseau' }),
  );

const Text = () => applyDecorators(IsString(), IsNotEmpty(), MaxLength(200));

/** Numéro à composer : chiffres, espaces, points, tirets, parenthèses, « + » en tête. */
const Phone = () => applyDecorators(Matches(/^\+?[0-9 ().-]{6,20}$/, { message: '$property : numéro de téléphone invalide' }), IsString());

/** Transport prévu : valeurs du bureau, ou reprises d'un calcul de trajet (`costCalculationId`). */
export class PlannedTransportDto {
  /** Km de l'aller (en charge) : le retour s'ajoute selon `returnMode`. */
  @IsOptional() @IsInt() @Min(0) @Max(20_000)
  plannedKm?: number;

  /** D'où viennent ces km : itinéraire (estimation) ou saisie. Sans précision, des km envoyés sont « saisis ». */
  @IsOptional() @IsEnum(KmSource)
  plannedKmSource?: KmSource;

  /** Jours mobilisés (camion et conducteur). */
  @IsOptional() @IsInt() @Min(0) @Max(60)
  plannedDays?: number;

  /** Péages et frais spécifiques de tout le trajet, en centimes. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000)
  plannedTollsCents?: number;

  /** Retour : à vide (par défaut, autant de km que l'aller), chargé (coût réparti) ou taux moyen de km à vide. */
  @IsOptional() @IsEnum(CostReturnMode)
  returnMode?: CostReturnMode;

  /** Retour chargé : km du chargement ramené (clé de répartition) ; vide = autant que l'aller. */
  @IsOptional() @IsInt() @Min(0) @Max(20_000)
  returnLoadedKm?: number;

  /** Calcul de trajet dont on reprend km, jours et péages (sauf ceux saisis ici). */
  @IsOptional() @IsUUID()
  costCalculationId?: string;
}

/** Correction au bureau, à tout moment : prévu, réel (figé à la livraison), camion et remorque. `null` efface la valeur. */
export class MissionTransportDto {
  @IsOptional() @IsInt() @Min(0) @Max(20_000) plannedKm?: number | null;
  @IsOptional() @IsEnum(KmSource) plannedKmSource?: KmSource | null;
  @IsOptional() @IsInt() @Min(0) @Max(60) plannedDays?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000) plannedTollsCents?: number | null;
  @IsOptional() @IsEnum(CostReturnMode) returnMode?: CostReturnMode;
  @IsOptional() @IsInt() @Min(0) @Max(20_000) returnLoadedKm?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(20_000) actualKm?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(60) actualDays?: number | null;
  /** Jours du conducteur, seulement s'ils diffèrent de ceux du camion (`null` : les mêmes). */
  @IsOptional() @IsInt() @Min(0) @Max(60) actualDriverDays?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000) actualTollsCents?: number | null;
  /** Mètres de plancher : corrigeables même après la livraison (partage du coût d'un chargement groupé). */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(99.99) loadingMeters?: number | null;
  @IsOptional() @IsUUID() truckId?: string | null;
  @IsOptional() @IsUUID() trailerId?: string | null;
}

export class CreateMissionDto extends IntersectionType(PlannedTransportDto, RequestIdDto) {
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

  /** Mètres de plancher occupés (MPL). @example 4.8 */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(99.99)
  loadingMeters?: number | null;

  @IsOptional() @IsString() @MaxLength(1000)
  instructions?: string;
}

// Le conducteur se change par /assign
export class UpdateMissionDto extends PartialType(OmitType(CreateMissionDto, ['driverId', 'requestId'] as const), { skipNullProperties: false }) {
  @Optional() @IsIn(['CANCELLED'])
  status?: 'CANCELLED';
}

export class AssignMissionDto {
  /** null : remet la mission « à affecter ». */
  @IsOptional() @IsUUID()
  driverId?: string | null;
}

export class DeliveredMissionDto {
  /** Heure réelle de la livraison, donnée par le conducteur ou le client. */
  @IsInstant()
  deliveredAt: string;
}

export class ListMissionsDto extends PaginationDto {
  @IsOptional() @IsEnum(MissionStatus)
  status?: MissionStatus;

  @IsOptional() @IsUUID()
  driverId?: string;

  @IsOptional() @IsUUID()
  clientId?: string;

  /** Missions dont le trajet touche la période : livraison à partir de `from`, enlèvement avant `to`. */
  @IsOptional() @IsInstant()
  from?: string;

  @IsOptional() @IsInstant()
  to?: string;

  /** `asc` : l'enlèvement le plus proche d'abord ; par défaut, le plus lointain. */
  @IsOptional() @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';

  /** Numéro, ville ou nom du client. */
  @IsOptional() @IsString() @MaxLength(100)
  q?: string;
}
