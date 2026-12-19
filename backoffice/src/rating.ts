// Notation mensuelle : mise en forme et aperçu de la note globale.
import dayjs from 'dayjs';

/** « 7,7 » : une décimale, virgule française. */
export const score = (value: number | null | undefined) => (value === null || value === undefined ? '-' : value.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

/** « décembre 2026 » à partir de « 2026-12 ». */
export const monthName = (month: string) => dayjs(`${month}-01`).format('MMMM YYYY');

/** Mois courant, « AAAA-MM ». */
export const currentMonth = () => dayjs().format('YYYY-MM');

/** Mois décalé (négatif : dans le passé), « AAAA-MM ». */
export const shiftMonth = (month: string, delta: number) => dayjs(`${month}-01`).add(delta, 'month').format('YYYY-MM');

/**
 * Aperçu de la note globale pendant la saisie : même calcul que l'API (somme(note × coefficient) / somme(coefficients), arrondi au dixième,
 * la moitié monte), en entiers. L'API reste seule juge : c'est elle qui enregistre.
 */
export function previewGlobal(entries: { score?: number | null; coefficient: number }[]): number | null {
  if (entries.some((e) => e.score === null || e.score === undefined)) return null;
  let weighted = 0;
  let weights = 0;
  for (const { score: value, coefficient } of entries) {
    const c = Math.round(coefficient * 100);
    weighted += Math.round((value as number) * 10) * c;
    weights += c;
  }
  return weights > 0 ? Math.floor((2 * weighted + weights) / (2 * weights)) / 10 : null;
}

/** Coefficients d'une note : ceux de sa saisie (elle les garde même corrigée), sinon les coefficients actuels. */
export function ratingCoefficients(rating: { scores: { criterion: string; coefficient: number }[] } | null | undefined, current: Record<string, number>): Record<string, number> {
  if (!rating) return current;
  return { ...current, ...Object.fromEntries(rating.scores.map((s) => [s.criterion, s.coefficient])) };
}

/** La note a été saisie avec d'autres coefficients que les coefficients actuels. */
export const hasOldCoefficients = (rating: { scores: { criterion: string; coefficient: number }[] } | null | undefined, current: Record<string, number>) =>
  !!rating && rating.scores.some((s) => s.coefficient !== current[s.criterion]);
