import { Prisma } from '@prisma/client';
import { today } from './dates';

/**
 * Numéro suivant d'une série : F-2026-0001, F-2026-0002...
 * Le compteur reste verrouillé jusqu'à la fin de la transaction `tx` et revient en arrière si elle
 * échoue : ni doublon, ni trou.
 */
export async function nextNumber(tx: Prisma.TransactionClient, prefix: 'F' | 'AV' | 'D' | 'M' | 'G', day = today()) {
  const year = day.getUTCFullYear();
  const { lastValue } = await tx.numberSequence.upsert({
    where: { prefix_year: { prefix, year } },
    create: { prefix, year, lastValue: 1 },
    update: { lastValue: { increment: 1 } },
  });
  return `${prefix}-${year}-${String(lastValue).padStart(4, '0')}`;
}
