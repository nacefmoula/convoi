import { Prisma } from '@prisma/client';
import { PDFDocument as PdfLib } from 'pdf-lib';
import { formatDay } from '../../common/dates';
import { BilledClient, renderDocument } from '../billing/document-pdf';
import { appendPdf, scanToPdf } from '../billing/scans';
import { Company } from '../settings/company';
import { TEMPLATE_DEFAULTS, fillTemplate } from '../settings/templates';

/** Tout ce qu'il faut pour produire le PDF, annexes comprises. */
export const FOR_PDF = {
  client: true,
  contract: { select: { number: true } },
  quote: { select: { number: true } },
  creditedInvoice: { select: { number: true, issueDate: true } },
  lines: {
    orderBy: { position: 'asc' },
    include: {
      waybill: {
        include: { pages: { where: { kind: 'DOCUMENT' }, orderBy: { position: 'asc' }, include: { file: true } } },
      },
    },
  },
} satisfies Prisma.InvoiceInclude;

/** IBAN par groupes de 4 caractères (« À COMPLÉTER » reste tel quel). */
const readableIban = (iban: string) => (/^[A-Z0-9]+$/.test(iban) ? iban.replace(/(.{4})(?=.)/g, '$1 ') : iban);

/** Pied de page d'une facture : le modèle (Paramètres › Modèles de documents), variables remplacées ; une ligne = un paragraphe. */
export function footerLines(footer: string, company: Company, dueDate: Date | null): string[] {
  const filled = fillTemplate(footer, {
    echeance: dueDate ? ` au plus tard le ${formatDay(dueDate)}` : '',
    iban: readableIban(company.iban),
    bic: company.bic,
    penalites: company.latePenalty,
    recouvrement: company.recoveryFee,
    escompte: company.discountTerms,
  });
  return filled.split('\n').filter((line) => line.trim());
}

type InvoiceForPdf = Prisma.InvoiceGetPayload<{ include: typeof FOR_PDF }>;

/** Facture ou avoir, suivi des scans des lettres de voiture facturées (pas des photos du chargement). */
export async function renderInvoice(
  invoice: InvoiceForPdf,
  company: Company,
  readFile: (storageKey: string) => Promise<Buffer>,
  footer: string = TEMPLATE_DEFAULTS.invoiceFooter,
): Promise<Buffer> {
  const isCredit = invoice.type === 'CREDIT_NOTE';
  const waybills = [...new Map(invoice.lines.flatMap(({ waybill }) => (waybill ? [[waybill.id, waybill] as const] : []))).values()];

  const details: [string, string][] = [['Date', invoice.issueDate ? formatDay(invoice.issueDate) : "à l'émission"]];
  if (invoice.dueDate) details.push(['Échéance', formatDay(invoice.dueDate)]);
  if (invoice.contract) details.push(['Contrat', invoice.contract.number]);
  if (invoice.quote) details.push(['Devis', invoice.quote.number]);

  const mentions: string[] = [];
  if (isCredit && invoice.creditedInvoice) {
    const { number, issueDate } = invoice.creditedInvoice;
    details.push(["Facture d'origine", number!]);
    mentions.push(`Avoir sur la facture ${number} du ${formatDay(issueDate!)}. Motif : ${invoice.creditReason}`);
  }
  if (invoice.vatExemptionNote) mentions.push(invoice.vatExemptionNote);
  if (!isCredit) {
    mentions.push(...footerLines(footer, company, invoice.dueDate));
  }
  const label = (number: string | null) => (number ? `CMR ${number}` : 'sans numéro');
  if (waybills.length) mentions.push(`En annexe, lettres de voiture : ${waybills.map((w) => label(w.number)).join(', ')}`);

  const main = await renderDocument({
    title: isCredit ? 'AVOIR' : 'FACTURE',
    number: invoice.number,
    details,
    company,
    client: (invoice.clientSnapshot as unknown as BilledClient | null) ?? invoice.client,
    lines: invoice.lines,
    vatRates: invoice.vatRates,
    totals: invoice,
    mentions,
  });
  if (!waybills.length) return main;

  const pdf = await PdfLib.load(main);
  for (const { number, pages } of waybills) {
    for (const [i, { file }] of pages.entries()) {
      const title = `Annexe - Lettre de voiture ${label(number)} - ${i + 1}/${pages.length}`;
      await appendPdf(pdf, await scanToPdf(await readFile(file.storageKey), file.mimeType, title));
    }
  }
  return Buffer.from(await pdf.save());
}
