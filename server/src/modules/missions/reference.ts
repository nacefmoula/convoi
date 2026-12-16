import { Prisma } from '@prisma/client';
import { nextNumber } from '../../common/numbering';

/** M-2026-0001, M-2026-0002... */
export const nextMissionReference = (tx: Prisma.TransactionClient) => nextNumber(tx, 'M');
