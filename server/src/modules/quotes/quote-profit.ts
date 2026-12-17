import { Prisma } from '@prisma/client';

/** Niveau de marge : rouge si négative, orange sous le seuil d'alerte des paramètres, sinon normal. */
export type MarginLevel = 'NEGATIVE' | 'LOW' | 'OK';

export interface Profit {
  costCents: number;
  priceCents: number;
  marginCents: number;
  /** Marge / prix, en % (une décimale) ; vide si le prix est nul. */
  marginPercent: number | null;
  level: MarginLevel;
}

const toCents = (euros: Prisma.Decimal.Value) => new Prisma.Decimal(euros).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();

/**
 * Prix de vente d'une ligne (HT, en centimes) et marge sur son prix de revient.
 * Le calcul de trajet donne le coût d'UN trajet : il est multiplié par la quantité de la ligne.
 */
export function lineProfit(
  line: { quantity: Prisma.Decimal.Value; unitPriceHt: Prisma.Decimal.Value },
  tripCostCents: number,
  marginAlertPpm: number,
): Profit {
  const priceCents = toCents(new Prisma.Decimal(line.quantity).mul(line.unitPriceHt));
  const costCents = new Prisma.Decimal(tripCostCents).mul(line.quantity).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
  return profitOf(costCents, priceCents, marginAlertPpm);
}

export function profitOf(costCents: number, priceCents: number, marginAlertPpm: number): Profit {
  const marginCents = priceCents - costCents;
  const ppm = priceCents === 0 ? null : new Prisma.Decimal(marginCents).mul(1_000_000).div(priceCents).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
  const level: MarginLevel = marginCents < 0 ? 'NEGATIVE' : ppm === null || ppm < marginAlertPpm ? 'LOW' : 'OK';
  return {
    costCents,
    priceCents,
    marginCents,
    marginPercent: ppm === null ? null : Math.round(ppm / 1000) / 10,
    level,
  };
}
