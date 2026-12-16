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

export function computeTotals(lines: AmountLine[]) {
  const rates = vatByRate(lines);
  const totalHt = sum(rates.map((r) => r.base));
  const totalVat = sum(rates.map((r) => r.vat));
  const totalTtc = totalHt.plus(totalVat);
  if (totalTtc.gte(10_000_000_000)) throw new BadRequestException('Montant total trop élevé');
  return { totalHt, totalVat, totalTtc };
}
