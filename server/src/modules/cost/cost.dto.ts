import { PartialType } from '@nestjs/swagger';
import { CostBase, CostFuelMode, CostHolding, CostReturnMode, CostTravelCode, KmSource } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Optional, IsDay } from '../../common/validation';
import { applyDecorators } from '@nestjs/common';

// Argent en centimes entiers, taux en millionièmes, coûts au km et prix au litre en Mc (voir engine/money.ts).
const MAX_CENTS = 1_000_000_000; // 10 millions d'euros
const MAX_MC = 100_000_000; // 1 000 € au km ou au litre : au-delà, c'est une erreur de saisie

/** Montant en centimes entiers, positif. */
const Cents = () => applyDecorators(IsInt(), Min(0), Max(MAX_CENTS));
/** Taux en millionièmes (13 % = 130 000). */
const Ppm = () => applyDecorators(IsInt(), Min(0), Max(1_000_000));
const Mc = () => applyDecorators(IsInt(), Min(0), Max(MAX_MC));
const Count = (max = 100_000) => applyDecorators(IsInt(), Min(0), Max(max));

// ---------- Paramètres de l'année ----------
export class UpdateYearSettingsDto {
  @Optional() @IsInt() @Min(1) @Max(366)
  workedDays?: number;

  @Optional() @IsInt() @Min(1) @Max(8784)
  annualHours?: number;

  /** Plafond mensuel de la Sécurité sociale. Obligatoire à la création d'une année. */
  @Optional() @IsInt() @Min(1) @Max(MAX_CENTS)
  pmssMonthlyCents?: number;

  @Optional() @Cents()
  structureCostCents?: number;

  /** Part des km à vide, en millionièmes (15 % = 150 000), moins de 100 %. */
  @Optional() @IsInt() @Min(0) @Max(999_999)
  emptyKmRatePpm?: number;

  @Optional() @Ppm()
  marginAlertPpm?: number;

  @Optional() @IsEnum(CostFuelMode)
  fuelMode?: CostFuelMode;

  /** Départements du prix de référence, séparés par des virgules (« 38,69 »). */
  @Optional() @IsString() @Matches(/^[0-9AB]{2,3}(,[0-9AB]{2,3})*$/, { message: 'fuelZone : numéros de département séparés par des virgules' })
  fuelZone?: string;

  /** Prix de la carte carburant, TTC par litre, en Mc (1,745 € = 174 500). */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_MC)
  manualFuelPriceTtcMc?: number | null;

  @Optional() @IsBoolean()
  fuelVatRecoverable?: boolean;

  @Optional() @Ppm()
  fuelVatRatePpm?: number;

  /** Remboursement partiel de TICPE gazole, en centimes par hectolitre. */
  @Optional() @IsInt() @Min(0) @Max(100_000)
  ticpeRefundCentsPerHl?: number;

  @Optional() @Ppm()
  fuelCardDiscountPpm?: number;

  @IsOptional() @IsString() @MaxLength(200)
  source?: string | null;

  @Optional() @IsBoolean()
  toVerify?: boolean;
}

export class DuplicateYearDto {
  /** Année à créer ; par défaut l'année suivante. */
  @IsOptional() @IsInt() @Min(2000) @Max(2100)
  targetYear?: number;
}

export class YearQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100)
  year?: number;
}

// ---------- Cotisations patronales et barème des frais de route ----------
export class CreateContributionDto {
  @IsInt() @Min(2000) @Max(2100)
  year: number;

  /** Identifiant stable dans l'année, ex. MALADIE. */
  @IsString() @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'code : majuscules, chiffres et _ (2 à 40 caractères)' })
  code: string;

  @IsString() @IsNotEmpty() @MaxLength(100)
  label: string;

  @Ppm()
  ratePpm: number;

  @IsEnum(CostBase)
  base: CostBase;

  /** Plafond en millièmes de PMSS (4 PMSS = 4000). */
  @IsOptional() @IsInt() @Min(1) @Max(100_000)
  ceilingPmssMilli?: number | null;

  @Optional() @IsBoolean()
  onlyAbovePmss?: boolean;

  /** Le taux est pris sur la fiche du conducteur (AT/MP). */
  @Optional() @IsBoolean()
  useDriverAtmpRate?: boolean;

  @Optional() @IsInt() @Min(0) @Max(1000)
  sortOrder?: number;

  @IsOptional() @IsString() @MaxLength(200)
  source?: string | null;

  @Optional() @IsBoolean()
  toVerify?: boolean;
}

export class UpdateContributionDto extends PartialType(CreateContributionDto, { skipNullProperties: false }) {}

export class ContributionQueryDto extends YearQueryDto {}

export class CreateTravelRateDto {
  @IsInt() @Min(2000) @Max(2100)
  year: number;

  @IsEnum(CostTravelCode)
  code: CostTravelCode;

  @IsString() @IsNotEmpty() @MaxLength(100)
  label: string;

  @Cents()
  amountCents: number;

  @IsOptional() @IsString() @MaxLength(200)
  source?: string | null;

  @Optional() @IsBoolean()
  toVerify?: boolean;
}

export class UpdateTravelRateDto extends PartialType(CreateTravelRateDto, { skipNullProperties: false }) {}

// ---------- Fiches coûts ----------
export class UpdateVehicleSheetDto {
  @Optional() @IsEnum(CostHolding)
  holding?: CostHolding;

  @Optional() @Cents()
  monthlyRentCents?: number;

  @IsOptional() @IsInt() @Min(1) @Max(240)
  rentMonths?: number | null;

  /** Fin du contrat de location (AAAA-MM-JJ). */
  @IsOptional() @IsDay()
  rentEndDate?: string | null;

  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS)
  purchasePriceCents?: number | null;

  @IsOptional() @IsInt() @Min(1) @Max(40)
  amortizationYears?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS)
  residualValueCents?: number | null;

  @Optional() @Cents()
  insuranceAnnualCents?: number;

  @Optional() @Cents()
  taxesAnnualCents?: number;

  @Optional() @Cents()
  parkingAnnualCents?: number;

  /** Litres aux 100 km multipliés par 10 (33,0 L = 330). */
  @IsOptional() @IsInt() @Min(1) @Max(1000)
  consumptionDeciL?: number | null;

  @IsOptional() @IsInt() @Min(1) @Max(1_000_000)
  annualKm?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS)
  tyreSetCents?: number | null;

  @IsOptional() @IsInt() @Min(1) @Max(2_000_000)
  tyreLifeKm?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS)
  maintenanceAnnualCents?: number | null;

  /** Entretien au km en Mc ; prioritaire sur le budget annuel. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_MC)
  maintenancePerKmMc?: number | null;

  @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;

  @Optional() @IsBoolean()
  toVerify?: boolean;
}

export class UpdateDriverSheetDto {
  @Optional() @Cents()
  baseMonthlyCents?: number;

  @Optional() @Cents()
  overtimeMonthlyCents?: number;

  @Optional() @Cents()
  seniorityBonusAnnualCents?: number;

  @Optional() @Cents()
  thirteenthMonthAnnualCents?: number;

  @Optional() @Cents()
  otherBonusesAnnualCents?: number;

  @Optional() @Cents()
  benefitsAnnualCents?: number;

  @Optional() @Count()
  travelMeals?: number;

  @Optional() @Count()
  travelSnacks?: number;

  @Optional() @Count()
  travelNights?: number;

  @Optional() @Count()
  travelGrandDeplacement?: number;

  /** Si renseigné, remplace le calcul au barème. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS)
  travelDirectAnnualCents?: number | null;

  /** Taux AT/MP propre à l'entreprise, en millionièmes. */
  @Optional() @Ppm()
  atmpRatePpm?: number;

  /** Réduction générale des cotisations, d'après le bulletin ou l'expert-comptable. */
  @Optional() @Cents()
  reductionsAnnualCents?: number;

  @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;
}

// ---------- Carburant ----------
export class AddFuelPriceDto {
  /** Prix TTC par litre, en Mc (1,745 € = 174 500). */
  @IsInt() @Min(1) @Max(MAX_MC)
  priceTtcMc: number;

  /** Zone du prix ; par défaut celle des paramètres de l'année. */
  @IsOptional() @IsString() @Matches(/^(FR|[0-9AB]{2,3}(,[0-9AB]{2,3})*)$/)
  zone?: string;

  @IsOptional() @IsDay()
  day?: string;

  @IsOptional() @IsInt() @Min(0) @Max(100_000)
  stationCount?: number;
}

// ---------- Calcul de trajet ----------
export class TripDto {
  /** Année des paramètres ; par défaut l'année en cours (sinon la plus récente disponible avant). */
  @IsOptional() @IsInt() @Min(2000) @Max(2100)
  year?: number;

  @IsOptional() @IsString() @MaxLength(120)
  label?: string;

  @IsString() @IsNotEmpty() @MaxLength(120)
  origin: string;

  @IsString() @IsNotEmpty() @MaxLength(120)
  destination: string;

  @IsUUID()
  truckId: string;

  @IsOptional() @IsUUID()
  trailerId?: string;

  @IsUUID()
  driverId: string;

  @IsEnum(CostReturnMode)
  returnMode: CostReturnMode;

  /** Km en charge à l'aller. */
  @IsInt() @Min(0) @Max(20_000)
  outKm: number;

  /** D'où viennent les km de l'aller : calculés par itinéraire (estimation) ou saisis. Informatif, sans effet sur le calcul. */
  @IsOptional() @IsEnum(KmSource)
  outKmSource?: KmSource;

  /** Km du retour ; par défaut ceux de l'aller. */
  @IsOptional() @IsInt() @Min(0) @Max(20_000)
  returnKm?: number;

  @IsOptional() @IsInt() @Min(0) @Max(60)
  outDays?: number;

  @IsOptional() @IsInt() @Min(0) @Max(60)
  returnDays?: number;

  @IsOptional() @Cents()
  tollsCents?: number;

  @IsOptional() @Cents()
  returnTollsCents?: number;

  @IsOptional() @Cents()
  extraFeesCents?: number;

  /** Retour chargé : clé de répartition avec l'autre mission. */
  @IsOptional() @IsIn(['KM', 'DAYS'])
  shareBasis?: 'KM' | 'DAYS';

  @IsOptional() @IsInt() @Min(0) @Max(20_000)
  otherKm?: number;

  @IsOptional() @IsInt() @Min(0) @Max(60)
  otherDays?: number;

  @IsOptional() @Cents()
  priceCents?: number;

  /** Prix de la carte carburant pour ce calcul (TTC par litre, en Mc) ; remplace le prix de référence. */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_MC)
  fuelPriceTtcMc?: number;
}

export class ListCalculationsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  limit: number = 50;
}

// ---------- Simulateur « et si » (rien n'est enregistré) ----------
export class SimulateDto {
  /** Variation du prix du gazole à la pompe, en %. */
  @Optional() @IsInt() @Min(-20) @Max(30)
  fuelPct?: number;

  /** Revalorisation des salaires, en %. */
  @Optional() @IsInt() @Min(0) @Max(10)
  salaryPct?: number;

  /** Taux de km à vide, en %. */
  @Optional() @IsInt() @Min(0) @Max(40)
  emptyKmPct?: number;

  /** Trajet type : km en charge, jours mobilisés, péages. */
  @Optional() @IsInt() @Min(1) @Max(5000)
  tripKm?: number;

  @Optional() @IsInt() @Min(0) @Max(30)
  tripDays?: number;

  @Optional() @Cents()
  tripTollsCents?: number;
}
