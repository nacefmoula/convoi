import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Ligne qui « occupe » sa lettre de voiture : brouillon, ou facture émise qui n'est pas entièrement
 * annulée par des avoirs. Après un avoir total, la lettre peut être facturée de nouveau.
 */
export function activeInvoiceLine(prisma: PrismaClient): Prisma.InvoiceLineWhereInput {
  return {
    invoice: { OR: [{ status: 'DRAFT' }, { creditedTtc: { lt: prisma.invoice.fields.totalTtc } }] },
  };
}
