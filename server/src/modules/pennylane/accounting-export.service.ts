import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { csvCents, csvFile } from '../../common/csv';
import { formatDay } from '../../common/dates';
import { textKey } from '../../common/text-key';
import { ZipEntry, zipStream } from '../../common/zip';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { BilledClient } from '../billing/document-pdf';
import { vatRatesOf } from '../billing/totals';
import { PAYMENT_LABELS } from '../charges/charges.service';
import { FilesService } from '../files/files.service';
import { PennylaneService } from './pennylane.service';

const RATES = [20, 10, 5.5, 2.1, 0];
const cents = (value: Prisma.Decimal) => value.times(100).toDecimalPlaces(0).toNumber();
const rateLabel = (rate: number) => `${String(rate).replace('.', ',')} %`;

/**
 * Export mensuel pour l'expert-comptable : tableaux CSV et tous les PDF, dans un ZIP. Solution de secours, sans lien avec Pennylane :
 * elle marche sans jeton, et même si la liaison est coupée.
 */
@Injectable()
export class AccountingExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly pennylane: PennylaneService,
  ) {}

  /** Ce que contiendra l'archive, à afficher avant le téléchargement. */
  async summary(month: string) {
    const { invoices, charges, payments } = await this.read(month);
    const of = (type: string) => invoices.filter((i) => i.type === type);
    const total = (type: string) => of(type).reduce((sum, i) => sum + cents(i.totalTtc), 0);
    return {
      month,
      invoices: of('INVOICE').length,
      invoicesTtcCents: total('INVOICE'),
      creditNotes: of('CREDIT_NOTE').length,
      creditNotesTtcCents: total('CREDIT_NOTE'),
      charges: charges.length,
      chargesTtcCents: charges.reduce((sum, c) => sum + c.amountTtcCents, 0),
      chargesWithoutReceipt: charges.filter((c) => !c.receipt).length,
      payments: payments.length,
      paymentsCents: payments.reduce((sum, p) => sum + cents(p.amount), 0),
    };
  }

  async archive(month: string, actor: AuthUser): Promise<AsyncGenerator<Buffer>> {
    const data = await this.read(month);
    await this.audit.log({ actor, action: 'EXPORT', entity: 'AccountingExport', after: { mois: month, factures: data.invoices.length, charges: data.charges.length, reglements: data.payments.length } });
    return zipStream(this.entries(data));
  }

  private async read(month: string) {
    const [year, m] = month.split('-').map(Number);
    const period = { gte: new Date(Date.UTC(year, m - 1, 1)), lt: new Date(Date.UTC(year, m, 1)) };
    const [invoices, charges, payments] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { status: 'ISSUED', issueDate: period },
        include: { client: true, creditedInvoice: { select: { number: true } }, pdf: { select: { storageKey: true } }, lines: true },
        orderBy: [{ type: 'asc' }, { number: 'asc' }],
      }),
      this.prisma.charge.findMany({ where: { cancelledAt: null, spentOn: period }, include: { nature: true, receipt: true }, orderBy: [{ spentOn: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.payment.findMany({ where: { paidOn: period }, include: { invoice: { select: { number: true, client: { select: { name: true } } } } }, orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }] }),
    ]);
    return { invoices, charges, payments };
  }

  private async *entries({ invoices, charges, payments }: Awaited<ReturnType<AccountingExportService['read']>>): AsyncGenerator<ZipEntry> {
    const csv = (name: string, lines: string[][]): ZipEntry => ({ name, content: Buffer.from(csvFile(lines), 'utf8') });
    const receiptName = (c: (typeof charges)[number]) => (c.receipt ? `charges/${c.spentOn.toISOString().slice(0, 10)}-${textKey(c.supplier).slice(0, 40)}-${c.id.slice(0, 8)}.pdf` : '');

    yield csv('factures-et-avoirs.csv', [
      ['Numéro', 'Type', 'Date', 'Échéance', 'Client', 'SIRET', 'N° TVA', ...RATES.map((r) => `HT à ${rateLabel(r)}`), ...RATES.filter((r) => r).map((r) => `TVA ${rateLabel(r)}`), 'Total HT', 'Total TVA', 'Total TTC', 'Facture d’origine', 'Fichier'],
      ...invoices.map((i) => {
        const sign = i.type === 'CREDIT_NOTE' ? -1 : 1;
        const client = (i.clientSnapshot as unknown as BilledClient | null) ?? i.client;
        const rates = new Map(vatRatesOf(i).map((r) => [r.rate, r]));
        const money = (value?: Prisma.Decimal) => (value ? csvCents(sign * cents(value)) : '');
        return [
          i.number!, sign < 0 ? 'Avoir' : 'Facture', formatDay(i.issueDate!), i.dueDate ? formatDay(i.dueDate) : '', client.name, client.siret ?? '', client.vatNumber ?? '',
          ...RATES.map((r) => money(rates.get(r)?.base)), ...RATES.filter((r) => r).map((r) => money(rates.get(r)?.vat)),
          money(i.totalHt), money(i.totalVat), money(i.totalTtc), i.creditedInvoice?.number ?? '', `factures/${i.number}.pdf`,
        ];
      }),
    ]);
    yield csv('reglements.csv', [
      ['Date', 'Facture', 'Client', 'Montant (négatif : remboursement)', 'Moyen', 'Référence'],
      ...payments.map((p) => [formatDay(p.paidOn), p.invoice.number!, p.invoice.client.name, csvCents(cents(p.amount)), p.method ?? '', p.reference ?? '']),
    ]);
    yield csv('charges.csv', [
      ['Date', 'Nature', 'Fournisseur', 'Montant TTC', 'TVA', 'Moyen de paiement', 'Payé par', 'Commentaire', 'Justificatif'],
      ...charges.map((c) => [
        formatDay(c.spentOn), c.nature.label, c.supplier, csvCents(c.amountTtcCents), c.vatCents === null ? '' : csvCents(c.vatCents), PAYMENT_LABELS[c.payment], c.paidBy, c.comment ?? '', receiptName(c) || 'manquant',
      ]),
    ]);

    // Un fichier illisible n'empêche pas d'exporter les autres : il est signalé
    const missing: string[] = [];
    const file = async (name: string, read: () => Promise<Buffer>): Promise<ZipEntry | null> => {
      try {
        return { name, content: await read() };
      } catch {
        missing.push(name);
        return null;
      }
    };
    for (const invoice of invoices) {
      const entry = await file(`factures/${invoice.number}.pdf`, () => this.files.content(invoice.pdf!.storageKey));
      if (entry) yield entry;
    }
    for (const charge of charges.filter((c) => c.receipt)) {
      const entry = await file(receiptName(charge), () => this.pennylane.receiptPdf(charge));
      if (entry) yield entry;
    }
    if (missing.length) yield { name: 'FICHIERS-MANQUANTS.txt', content: Buffer.from(`Fichiers introuvables ou illisibles sur le serveur :\r\n${missing.join('\r\n')}\r\n`, 'utf8') };
  }
}
