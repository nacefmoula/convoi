import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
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

  /** Kilométrage contractuel sur toute la durée. */
  @IsOptional() @IsInt() @Min(1) @Max(5_000_000)
  contractKm?: number | null;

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
  /** running = en cours, ending = fin dans 90 jours ou moins, ended = terminés. */
  @IsOptional() @IsIn(['running', 'ending', 'ended', 'all'])
  view?: 'running' | 'ending' | 'ended' | 'all';
}
