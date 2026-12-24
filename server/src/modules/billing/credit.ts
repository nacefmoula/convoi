import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AmountLine, VatRate, vatByRate, vatRatesOf } from './totals';

type Billed = { lines: AmountLine[]; vatRates?: Prisma.JsonValue | null };

const ZERO = new Prisma.Decimal(0);
const label = (rate: number) => `${String(rate).replace('.', ',')} %`;
const euros = (value: Prisma.Decimal) => `${value.toFixed(2).replace('.', ',')} €`;

/**
 * TVA d'un avoir, taux par taux, d'après la facture d'origine et les avoirs déjà émis sur elle.
 * - Un taux absent de la facture est refusé, et le montant HT ne dépasse jamais ce qui reste à créditer à ce taux.
 * - L'avoir qui solde un taux reprend toute la TVA restante : sans cela, l'arrondi de plusieurs avoirs partiels laisse un centime.
 */
export function creditRates(invoice: Billed, previous: Billed[], lines: AmountLine[]): VatRate[] {
  const billed = new Map(vatRatesOf(invoice).map((r) => [r.rate, r]));
  const credited = previous.flatMap(vatRatesOf);
  return vatByRate(lines).map(({ rate, base, vat }) => {
    const origin = billed.get(rate);
    if (!origin) {
      throw new ConflictException(`La facture ne comporte pas de TVA à ${label(rate)} : l'avoir doit reprendre ses taux (${[...billed.keys()].map(label).join(', ')})`);
    }
    const before = credited.filter((r) => r.rate === rate);
    const baseLeft = before.reduce((left, r) => left.minus(r.base), origin.base);
    const vatLeft = before.reduce((left, r) => left.minus(r.vat), origin.vat);
    if (base.gt(baseLeft)) throw new ConflictException(`Avoir supérieur au montant restant de la facture à ${label(rate)} (${euros(baseLeft)} HT)`);
    return { rate, base, vat: base.eq(baseLeft) ? vatLeft : Prisma.Decimal.max(ZERO, Prisma.Decimal.min(vat, vatLeft)) };
  });
}
