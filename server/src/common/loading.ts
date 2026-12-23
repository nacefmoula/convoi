// Mètres de plancher (MPL) : partage d'un coût entre les missions d'un même chargement, et taux de remplissage. Fonctions pures.
import { Prisma } from '@prisma/client';

/** Longueur utile d'une semi-remorque standard, quand la remorque n'est pas encore connue. */
export const STANDARD_LENGTH_M = 13.6;

/** Mètres en centimètres entiers : aucun calcul de part ne se fait en flottant. */
export const toCentimeters = (meters: Prisma.Decimal.Value | null | undefined) =>
  meters === null || meters === undefined ? null : new Prisma.Decimal(meters).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();

/**
 * Partage un montant entier selon des poids entiers : chaque part est arrondie vers le bas, puis les unités qui restent vont aux plus
 * grands restes (à égalité, au premier de la liste). La somme des parts est toujours exactement `total`.
 */
export function splitExactly(total: number, weights: number[]): number[] {
  if (!Number.isSafeInteger(total) || total < 0) throw new RangeError(`montant entier positif attendu (${total})`);
  if (!weights.length || weights.some((w) => !Number.isSafeInteger(w) || w < 0)) throw new RangeError('poids entiers positifs attendus');
  const sum = weights.reduce((a, b) => a + BigInt(b), 0n);
  if (sum === 0n) throw new RangeError('au moins un poids doit être supérieur à zéro');
  const raw = weights.map((w, index) => ({ index, part: (BigInt(total) * BigInt(w)) / sum, rest: (BigInt(total) * BigInt(w)) % sum }));
  let left = total - raw.reduce((a, r) => a + Number(r.part), 0);
  const parts = raw.map((r) => Number(r.part));
  for (const { index } of [...raw].sort((a, b) => (a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1))) {
    if (left-- <= 0) break;
    parts[index]++;
  }
  return parts;
}

/**
 * Poids de chaque mission d'un chargement : ses mètres de plancher. S'il en manque un seul, le partage n'aurait pas de sens au prorata :
 * tout le monde compte alors pour une part égale.
 */
export function loadWeights(meters: (Prisma.Decimal.Value | null)[]): { basis: 'MPL' | 'EQUAL'; weights: number[] } {
  const cm = meters.map(toCentimeters);
  return cm.every((v): v is number => v !== null && v > 0) ? { basis: 'MPL', weights: cm } : { basis: 'EQUAL', weights: cm.map(() => 1) };
}

/** Taux de remplissage en %, arrondi à l'entier ; `over` : la longueur utile est dépassée (avertissement, jamais un blocage). */
export function fillRate(totalCm: number, capacityCm: number) {
  return { percent: Math.round((totalCm * 100) / capacityCm), over: totalCm > capacityCm };
}
