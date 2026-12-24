import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export interface AmountLine {
  quantity: Prisma.Decimal.Value;
  unitPriceHt: Prisma.Decimal.Value;
  vatRate: Prisma.Decimal.Value;
}

const sum = (values: Prisma.Decimal[]) => values.reduce((a, b) => a.plus(b), new Prisma.Decimal(0));

export const lineTotal = (line: AmountLine) =>
  new Prisma.Decimal(line.quantity).times(line.unitPriceHt).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** TVA calculée sur le total de chaque taux, puis arrondie au centime. */
export function vatByRate(lines: AmountLine[]) {
  const bases = new Map<string, Prisma.Decimal>();
  for (const line of lines) {
    const rate = new Prisma.Decimal(line.vatRate).toString();
    bases.set(rate, (bases.get(rate) ?? new Prisma.Decimal(0)).plus(lineTotal(line)));
  }
  return [...bases]
    .map(([rate, base]) => ({
      rate: Number(rate),
      base,
      vat: base.times(rate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    }))
    .sort((a, b) => b.rate - a.rate);
}

export type VatRate = ReturnType<typeof vatByRate>[number];

/** Totaux d'une liste de taux déjà calculés. */
export function totalsOf(rates: VatRate[]) {
  const totalHt = sum(rates.map((r) => r.base));
  const totalVat = sum(rates.map((r) => r.vat));
  const totalTtc = totalHt.plus(totalVat);
  if (totalTtc.gte(10_000_000_000)) throw new BadRequestException('Montant total trop élevé');
  return { totalHt, totalVat, totalTtc };
}

export const computeTotals = (lines: AmountLine[]) => totalsOf(vatByRate(lines));

interface FrozenRate {
  rate: number;
  baseCents: number;
  vatCents: number;
}
const toCents = (value: Prisma.Decimal) => value.times(100).toDecimalPlaces(0).toNumber();
export const freezeRates = (rates: VatRate[]): FrozenRate[] => rates.map(({ rate, base, vat }) => ({ rate, baseCents: toCents(base), vatCents: toCents(vat) }));

/** TVA par taux d'une facture ou d'un avoir : celle figée à l'émission si elle existe, sinon calculée sur les lignes. */
export function vatRatesOf({ lines, vatRates }: { lines: AmountLine[]; vatRates?: Prisma.JsonValue | null }): VatRate[] {
  if (!Array.isArray(vatRates)) return vatByRate(lines);
  return (vatRates as unknown as FrozenRate[]).map(({ rate, baseCents, vatCents }) => ({
    rate, base: new Prisma.Decimal(baseCents).div(100), vat: new Prisma.Decimal(vatCents).div(100),
  }));
}
