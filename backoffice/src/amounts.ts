// Montants des devis et factures, calculés comme l'API : en entiers, la moitié de centime monte. Avec des nombres à virgule, 1,05 × 17,90 € donnait 18,79 € au lieu de 18,80 €.

type Amount = string | number | null | undefined;
const hundredths = (value: Amount) => BigInt(Math.round(Number(value ?? 0) * 100) || 0);
/** Division arrondie, la moitié monte (valeurs positives). */
const divide = (value: bigint, by: bigint) => (value * 2n + by) / (by * 2n);

interface LineAmounts {
  quantity?: Amount;
  unitPriceHt?: Amount;
  vatRate?: Amount;
}

const lineCents = (line?: LineAmounts) => divide(hundredths(line?.quantity) * hundredths(line?.unitPriceHt), 100n);

/** Total HT d'une ligne, en euros. */
export const lineTotal = (line?: LineAmounts): number => Number(lineCents(line)) / 100;

/** Totaux d'un document, en euros : la TVA se calcule sur la somme des lignes de chaque taux. */
export function documentTotals(lines: (LineAmounts | undefined)[]): { ht: number; vat: number; ttc: number } {
  const bases = new Map<bigint, bigint>();
  for (const line of lines) {
    const rate = hundredths(line?.vatRate); // 5,5 % -> 550
    bases.set(rate, (bases.get(rate) ?? 0n) + lineCents(line));
  }
  let ht = 0n;
  let vat = 0n;
  for (const [rate, base] of bases) {
    ht += base;
    vat += divide(base * rate, 10_000n);
  }
  return { ht: Number(ht) / 100, vat: Number(vat) / 100, ttc: Number(ht + vat) / 100 };
}
