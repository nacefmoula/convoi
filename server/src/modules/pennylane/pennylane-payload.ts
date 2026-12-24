import { Charge, Prisma } from '@prisma/client';
import { BilledClient } from '../billing/document-pdf';
import { lineTotal, vatRatesOf } from '../billing/totals';

/** Ce que le logiciel écrit dans Pennylane, sans aucun appel. Champs : https://pennylane.readme.io (API Entreprise v2). */

const cents = (value: Prisma.Decimal) => value.times(100).toDecimalPlaces(0).toNumber();
/** Montant en texte, comme demandé par Pennylane : « 1234.56 ». */
export const amount = (value: number) => (value / 100).toFixed(2);
const day = (date: Date) => date.toISOString().slice(0, 10);

/** Taux de TVA français vers le code Pennylane. */
const VAT_CODES: Record<string, string> = { 20: 'FR_200', 10: 'FR_100', 5.5: 'FR_55', 2.1: 'FR_21', 0: 'exempt' };

export const siren = (siret: string | null | undefined) => (siret && /^\d{9}/.test(siret) ? siret.slice(0, 9) : null);
/** Noms comparés sans accents, majuscules, ponctuation ni forme de l'espace. */
export const nameKey = (name: string | null | undefined) => (name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Délais que Pennylane connaît ; un autre délai est laissé vide, l'échéance de chaque facture fait foi. */
const CONDITIONS: Record<number, string> = { 0: 'upon_receipt', 7: '7_days', 15: '15_days', 30: '30_days' };

export function customerPayload(id: string, client: BilledClient & { email?: string | null; phone?: string | null; paymentTermsDays?: number }) {
  return {
    name: client.name,
    external_reference: id,
    billing_address: { address: client.address, postal_code: client.postalCode, city: client.city, country_alpha2: client.country },
    ...(siren(client.siret) ? { reg_no: siren(client.siret) } : {}),
    ...(client.vatNumber ? { vat_number: client.vatNumber } : {}),
    ...(client.email ? { emails: [client.email] } : {}),
    ...(client.phone ? { phone: client.phone } : {}),
    ...(CONDITIONS[client.paymentTermsDays ?? -1] ? { payment_conditions: CONDITIONS[client.paymentTermsDays!] } : {}),
  };
}

interface InvoiceForPennylane {
  id: string;
  type: 'INVOICE' | 'CREDIT_NOTE';
  number: string | null;
  issueDate: Date | null;
  dueDate: Date | null;
  totalHt: Prisma.Decimal;
  totalVat: Prisma.Decimal;
  totalTtc: Prisma.Decimal;
  creditReason: string | null;
  vatRates?: Prisma.JsonValue | null;
  creditedInvoice: { number: string | null } | null;
  lines: { designation: string; quantity: Prisma.Decimal; unit: string | null; unitPriceHt: Prisma.Decimal; vatRate: Prisma.Decimal }[];
}

/**
 * Facture ou avoir déjà numéroté. La TVA est arrondie par taux sur la facture : on la répartit entre les lignes
 * pour que leur somme retombe exactement sur les totaux du PDF. Un avoir part en montants négatifs.
 */
export function invoicePayload(invoice: InvoiceForPennylane, links: { fileId: string; customerId: string; creditedId?: string | null }) {
  const credit = invoice.type === 'CREDIT_NOTE';
  const sign = credit ? -1 : 1;
  const vat = vatOfLines(invoice.lines, invoice.vatRates);
  const label = credit ? `Avoir ${invoice.number} sur la facture ${invoice.creditedInvoice?.number ?? ''} - ${invoice.creditReason ?? ''}` : `Facture ${invoice.number}`;
  return {
    file_attachment_id: Number(links.fileId),
    customer_id: Number(links.customerId),
    invoice_number: invoice.number,
    external_reference: invoice.id,
    label: label.slice(0, 250),
    currency: 'EUR',
    date: day(invoice.issueDate!),
    deadline: day(invoice.dueDate ?? invoice.issueDate!),
    currency_amount_before_tax: amount(sign * cents(invoice.totalHt)),
    currency_tax: amount(sign * cents(invoice.totalVat)),
    currency_amount: amount(sign * cents(invoice.totalTtc)),
    ...(credit && links.creditedId ? { credited_invoice_id: Number(links.creditedId) } : {}),
    invoice_lines: invoice.lines.map((line, i) => ({
      label: line.designation.slice(0, 250),
      quantity: line.quantity.toNumber(),
      unit: line.unit || 'unité',
      raw_currency_unit_price: line.unitPriceHt.times(sign).toFixed(2),
      vat_rate: VAT_CODES[line.vatRate.toString()],
      currency_tax: amount(sign * vat[i]),
      currency_amount: amount(sign * (cents(lineTotal(line)) + vat[i])),
    })),
  };
}

/** TVA de chaque ligne, en centimes : la somme par taux est celle de la facture (l'écart d'arrondi va aux plus grands restes). */
export function vatOfLines(lines: Pick<InvoiceForPennylane['lines'][number], 'quantity' | 'unitPriceHt' | 'vatRate'>[], vatRates?: Prisma.JsonValue | null): number[] {
  const result = lines.map(() => 0);
  for (const { rate, vat } of vatRatesOf({ lines, vatRates })) {
    const own = lines.flatMap((line, index) => {
      if (line.vatRate.toNumber() !== rate) return [];
      const exact = lineTotal(line).times(rate).toNumber(); // centimes
      return [{ index, floor: Math.floor(exact + 1e-9), rest: exact - Math.floor(exact + 1e-9) }];
    });
    let missing = cents(vat) - own.reduce((sum, l) => sum + l.floor, 0);
    for (const line of [...own].sort((a, b) => b.rest - a.rest)) {
      const step = Math.sign(missing); // négatif : l'avoir qui solde reprend un centime de TVA de moins que ses lignes
      result[line.index] = line.floor + step;
      missing -= step;
    }
  }
  return result;
}

/** Taux de TVA d'une charge, déduit de ses montants ; « mixed » si le ticket mélange plusieurs taux. */
export function chargeVatCode(ttcCents: number, vatCents: number | null): string {
  if (!vatCents) return 'exempt';
  const match = [20, 10, 5.5, 2.1].find((rate) => Math.abs(Math.round((ttcCents * rate) / (100 + rate)) - vatCents) <= 1);
  return match ? VAT_CODES[match] : 'mixed';
}

export function chargePayload(charge: Pick<Charge, 'id' | 'spentOn' | 'amountTtcCents' | 'vatCents'>, links: { fileId: string; supplierId: string }) {
  const vat = charge.vatCents ?? 0;
  const line = { currency_amount: amount(charge.amountTtcCents), currency_tax: amount(vat), vat_rate: chargeVatCode(charge.amountTtcCents, charge.vatCents) };
  return {
    file_attachment_id: Number(links.fileId),
    supplier_id: Number(links.supplierId),
    external_reference: charge.id,
    currency: 'EUR',
    date: day(charge.spentOn),
    deadline: day(charge.spentOn), // déjà payée
    currency_amount_before_tax: amount(charge.amountTtcCents - vat),
    currency_tax: amount(vat),
    currency_amount: amount(charge.amountTtcCents),
    // TVA inconnue ici : le comptable la complète d'après le justificatif
    import_as_incomplete: charge.vatCents === null,
    invoice_lines: [line],
  };
}

/** Ce qui compte dans une charge envoyée : si l'un de ces éléments change ensuite, l'écran le signale. */
export const chargeDigest = (c: Pick<Charge, 'spentOn' | 'amountTtcCents' | 'vatCents' | 'supplierKey' | 'receiptId'>) =>
  [day(c.spentOn), c.amountTtcCents, c.vatCents ?? '', c.supplierKey, c.receiptId ?? ''].join('|');

/** Montant TTC d'une pièce Pennylane en centimes, ou null s'il n'est pas lisible. */
export function remoteCents(value: string | null | undefined): number | null {
  const number = value === null || value === undefined || value === '' ? NaN : Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) : null;
}
