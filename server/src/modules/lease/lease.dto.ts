import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsDay } from '../../common/validation';

const MAX_CENTS = 1_000_000_000; // 10 millions d'euros
const MAX_MC = 100_000_000; // 1 000 € au km : au-delà, c'est une erreur de saisie

/** Texte nettoyé : un champ vidé devient `null` (= effacé). */
const Clean = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value));

export class UpdateLeaseDto {
  @IsIn(['LLD', 'LOA'])
  holding: 'LLD' | 'LOA';

  /** Premier jour du contrat (AAAA-MM-JJ). La fin se calcule : début + durée - 1 jour. */
  @IsDay()
  rentStartDate: string;

  @IsInt() @Min(1) @Max(240)
  rentMonths: number;

  /** Loyer mensuel HT en centimes : le même que sur la fiche coûts (une seule saisie). */
  @IsInt() @Min(0) @Max(MAX_CENTS)
  monthlyRentCents: number;

  @Clean() @IsOptional() @IsString() @MaxLength(120)
  lessor?: string | null;

  @Clean() @IsOptional() @IsString() @MaxLength(60)
  contractNumber?: string | null;

  /** Kilométrage contractuel sur toute la durée. L'API stocke toujours le total. */
  @IsOptional() @IsInt() @Min(1) @Max(5_000_000)
  contractKm?: number | null;

  /** Ou kilométrage par an : l'API en tire le total (par an x durée / 12). Un seul des deux champs. */
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000)
  contractKmPerYear?: number | null;

  /** Compteur du camion au début du contrat (pour compter les km parcourus). */
  @IsOptional() @IsInt() @Min(0) @Max(5_000_000)
  contractStartKm?: number | null;

  /** Coût du km supplémentaire, en Mc (1 € = 100 000 Mc). */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_MC)
  extraKmMc?: number | null;

  @Clean() @IsOptional() @IsString() @MaxLength(120)
  contactName?: string | null;

  @Clean() @IsOptional() @IsString() @MaxLength(30)
  contactPhone?: string | null;

  @Clean() @IsOptional() @IsEmail() @MaxLength(120)
  contactEmail?: string | null;
}

export class ListLeasesDto {
  /** running = en cours, ending = fin dans 90 jours ou moins, ended = échus (à régler), closed = terminés (restitués ou achetés). */
  @IsOptional() @IsIn(['running', 'ending', 'ended', 'closed', 'all'])
  view?: 'running' | 'ending' | 'ended' | 'closed' | 'all';
}

/** Terminer un contrat : trois issues. La suppression, elle, ne sert qu'à corriger une erreur de saisie. */
export class EndLeaseDto {
  /** RETURNED = véhicule restitué ; PURCHASED = option d'achat levée (LOA) ; EXTENDED = prolongation. */
  @IsIn(['RETURNED', 'PURCHASED', 'EXTENDED'])
  outcome: 'RETURNED' | 'PURCHASED' | 'EXTENDED';

  /** Jour de la restitution ou du rachat (aujourd'hui par défaut). */
  @IsOptional() @IsDay()
  date?: string;

  @Clean() @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;

  /** Restitution : passer aussi le véhicule en « Retiré » (refusé s'il est encore affecté à un conducteur). */
  @ValidateIf((o: EndLeaseDto) => o.outcome === 'RETURNED') @IsOptional() @IsBoolean()
  retireVehicle?: boolean;

  /** Rachat : prix de rachat HT en centimes, amorti ensuite sur la fiche coûts. */
  @ValidateIf((o: EndLeaseDto) => o.outcome === 'PURCHASED') @IsInt() @Min(0) @Max(MAX_CENTS)
  purchasePriceCents?: number;

  @ValidateIf((o: EndLeaseDto) => o.outcome === 'PURCHASED') @IsInt() @Min(1) @Max(30)
  amortizationYears?: number;

  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS)
  residualValueCents?: number | null;

  /** Prolongation : nouveau dernier jour du contrat et nouveau loyer mensuel HT. */
  @ValidateIf((o: EndLeaseDto) => o.outcome === 'EXTENDED') @IsDay()
  endDate?: string;

  @ValidateIf((o: EndLeaseDto) => o.outcome === 'EXTENDED') @IsInt() @Min(0) @Max(MAX_CENTS)
  monthlyRentCents?: number;
}
