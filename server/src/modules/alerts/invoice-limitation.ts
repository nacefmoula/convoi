import { AlertType, Prisma } from '@prisma/client';
import { formatDay, today } from '../../common/dates';
import { limitationDate, limitationStep } from '../../common/reminders';
import { PrismaService } from '../../prisma/prisma.service';
import type { WantedAlert } from './expiry-alerts';

export const DELIVERY_SELECT = {
  orderBy: { position: 'asc' },
  include: { waybill: { select: { mission: { select: { deliveredAt: true } } } } },
} satisfies Prisma.Invoice$linesArgs;

interface Delivered {
  issueDate: Date | null;
  lines: { waybill: { mission: { deliveredAt: Date | null } | null } | null }[];
}

/** Première livraison facturée ; sans mission reliée, la date de la facture (`known` = false : à vérifier). */
export function deliveryOf({ issueDate, lines }: Delivered): { from: Date; known: boolean } | null {
  const delivered = lines.flatMap((l) => l.waybill?.mission?.deliveredAt ?? []).map((d) => today(d).getTime());
  if (delivered.length) return { from: new Date(Math.min(...delivered)), known: true };
  return issueDate ? { from: issueDate, known: false } : null;
}

/**
 * Prescription d'un an en transport (Code de commerce, L133-6) : alerte à 9 et 11 mois après la livraison, puis une fois le délai passé.
 * Un litige ne l'arrête pas : seuls un règlement complet ou un avoir total ferment l'alerte.
 */
export async function wantedLimitationAlerts(prisma: PrismaService): Promise<WantedAlert[]> {
  const invoices = await prisma.invoice.findMany({
    where: { type: 'INVOICE', status: 'ISSUED', paymentStatus: { in: ['UNPAID', 'PARTIAL'] } },
    include: { client: { select: { name: true } }, lines: DELIVERY_SELECT },
  });
  const day = today();
  return invoices.flatMap((invoice): WantedAlert[] => {
    const delivery = deliveryOf(invoice);
    const step = delivery && limitationStep(delivery.from, day);
    if (!delivery || !step) return [];
    const deadline = limitationDate(delivery.from);
    return [{
      type: AlertType.INVOICE_LIMITATION,
      title: `Prescription — facture ${invoice.number}, ${invoice.client.name} : ${step === 12 ? 'délai d’un an dépassé depuis' : 'à réclamer avant'} le ${formatDay(deadline)}`,
      description: delivery.known
        ? `Livraison du ${formatDay(delivery.from)}. En transport, une facture impayée se prescrit par un an.`
        : `Date de livraison inconnue : délai compté depuis la facture du ${formatDay(delivery.from)}, à vérifier.`,
      invoiceId: invoice.id,
      deadline,
      dedupeKey: `limitation:${invoice.id}:${delivery.from.toISOString().slice(0, 10)}:${step}`,
    }];
  });
}
