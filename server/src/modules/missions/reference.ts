import { Prisma } from '@prisma/client';
import { today } from '../../common/dates';

/** M-2026-0001, M-2026-0002... */
export async function nextMissionReference(tx: Prisma.TransactionClient): Promise<string> {
  const year = today().getUTCFullYear();
  const { lastValue } = await tx.numberSequence.upsert({
    where: { prefix_year: { prefix: 'M', year } },
    create: { prefix: 'M', year, lastValue: 1 },
    update: { lastValue: { increment: 1 } },
  });
  return `M-${year}-${String(lastValue).padStart(4, '0')}`;
}
