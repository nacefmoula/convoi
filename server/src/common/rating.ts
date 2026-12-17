// Notation mensuelle des conducteurs : six critères notés sur 10, note globale = moyenne pondérée par les coefficients.
import { BadRequestException } from '@nestjs/common';
import { RatingCriterion } from '@prisma/client';

/** Les six critères, dans l'ordre d'affichage. */
export const CRITERIA: RatingCriterion[] = ['PONCTUALITE', 'CONDUITE_ECO', 'TEMPS_TRAVAIL', 'TEMPS_CONDUITE', 'COMMUNICATION_CLIENT', 'RELATION_ENTREPRISE'];

export type Coefficients = Record<RatingCriterion, number>;

/** Sans réglage dans les Paramètres, tous les critères pèsent pareil. */
export const DEFAULT_COEFFICIENTS: Coefficients = Object.fromEntries(CRITERIA.map((c) => [c, 1])) as Coefficients;

/**
 * Note globale = somme(note × coefficient) / somme(coefficients), arrondie à 1 décimale (la moitié monte : 8,25 donne 8,3).
 * Calcul en entiers (notes en dixièmes, coefficients en centièmes) : pas d'erreur d'arrondi des nombres à virgule.
 */
export function globalScore(entries: { score: number; coefficient: number }[]): number {
  let weighted = 0;
  let weights = 0;
  for (const { score, coefficient } of entries) {
    const coefficient100 = Math.round(coefficient * 100);
    weighted += Math.round(score * 10) * coefficient100;
    weights += coefficient100;
  }
  if (weights <= 0) throw new BadRequestException('Au moins un coefficient doit être supérieur à zéro');
  return Math.floor((2 * weighted + weights) / (2 * weights)) / 10;
}

/** « 2026-12 » vers le premier jour du mois (minuit UTC, comme les autres dates sans heure). */
export function parseMonth(value: string): Date {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw new BadRequestException('Le mois doit être au format AAAA-MM');
  return new Date(`${value}-01T00:00:00Z`);
}

/** Premier jour du mois d'un jour donné. */
export const monthOf = (day: Date) => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));

/** Mois décalé de `delta` mois (négatif : dans le passé). */
export const addMonthsTo = (month: Date, delta: number) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + delta, 1));

/** « AAAA-MM ». */
export const monthKey = (month: Date) => month.toISOString().slice(0, 7);
