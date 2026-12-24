import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, formatDay, toDate, today } from '../../common/dates';
import { isProduction } from '../../common/env';
import { lockKey, lockRows } from '../../common/lock';
import { assertSeen, requestKey } from '../../common/resend';
import { nextNumber } from '../../common/numbering';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { billedClient } from '../billing/document-pdf';
import { MailService } from '../billing/mail.service';
import { SendDocumentDto } from '../billing/send.dto';
import { creditRates } from '../billing/credit';
import { AmountLine, computeTotals, freezeRates, totalsOf, vatByRate } from '../billing/totals';
import { FilesService } from '../files/files.service';
import { missingCompanyFields } from '../settings/company';
import { SettingsService } from '../settings/settings.service';
import { activeInvoiceLine } from '../waybills/invoiced';
import { fillTemplate } from '../settings/templates';
import { FOR_PDF, renderInvoice } from './invoice-pdf';
import {
  CreateInvoiceDto, CreatePaymentDto, CreditNoteDto, InvoiceLineDto, ListInvoicesDto, UpdateInvoiceDto,
} from './invoices.dto';

type Tx = Prisma.TransactionClient;

const INCLUDE = {
  client: { select: { id: true, name: true, email: true } },
  contract: { select: { id: true, number: true } },
  quote: { select: { id: true, number: true } },
  creditedInvoice: { select: { id: true, number: true } },
  creditNotes: { select: { id: true, number: true, status: true, issueDate: true, totalTtc: true } },
  payments: { orderBy: { paidOn: 'asc' } },
  lines: { orderBy: { position: 'asc' }, include: { waybill: { select: { id: true, number: true } } } },
} satisfies Prisma.InvoiceInclude;

const withPositions = (lines: InvoiceLineDto[]) =>
  lines.map(({ designation, quantity, unit, unitPriceHt, vatRate, loadingMeters, waybillId }, i) => ({
    designation, quantity, unit, unitPriceHt, vatRate, loadingMeters, waybillId, position: i + 1,
  }));

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
  ) {}

  async list({ page, pageSize, q, ...filters }: ListInvoicesDto) {
    const contains = { contains: q, mode: 'insensitive' as const };
    const where: Prisma.InvoiceWhereInput = { ...filters, OR: q ? [{ number: contains }, { client: { name: contains } }] : undefined };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.invoice.findMany({
        where,
        include: { client: INCLUDE.client, creditedInvoice: INCLUDE.creditedInvoice },
        // Brouillons en tête (à finir), puis de la plus récente à la plus ancienne, dans l'ordre des numéros
        orderBy: [{ status: 'asc' }, { issueDate: { sort: 'desc', nulls: 'first' } }, { number: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.invoice.count({ where }),
    ]);
    return { items: items.map(withBalance), total, page, pageSize };
  }

  /** Toutes les factures émises dont il reste quelque chose à encaisser, avoirs déduits, de la plus ancienne échéance à la plus récente. */
  async unpaid() {
    const invoices = await this.prisma.invoice.findMany({
      where: { type: 'INVOICE', status: 'ISSUED', paymentStatus: { in: ['UNPAID', 'PARTIAL'] } },
      include: { client: INCLUDE.client, creditedInvoice: INCLUDE.creditedInvoice },
      orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
    });
    return invoices.map(withBalance).filter((invoice) => invoice.balanceDue?.gt(0));
  }

  async get(id: string) {
    const invoice = await this.prisma.invoice.findUnique({ where: { id }, include: INCLUDE });
    if (!invoice) throw new NotFoundException('Facture introuvable');
    return withBalance(invoice);
  }

  // ---------- brouillons ----------

  /** Facture directe. */
  async create({ requestId, ...dto }: CreateInvoiceDto, actor: AuthUser) {
    const id = await this.prisma.$transaction(async (tx) => {
      const { key, known } = await this.alreadySent(tx, requestId, actor);
      if (known) return known;
      await this.checkContent(tx, dto);
      return this.createDraft(tx, dto, actor, { requestId: key });
    });
    return this.get(id);
  }

  /** Une ligne par lettre de voiture ; les prix restent à saisir avant l'émission. */
  async createFromWaybills(waybillIds: string[], actor: AuthUser) {
    const waybills = await this.prisma.waybill.findMany({
      where: { id: { in: waybillIds } },
      include: { mission: true },
      orderBy: { scannedAt: 'asc' },
    });
    if (waybills.length !== waybillIds.length) throw new NotFoundException('Lettre de voiture introuvable');
    const [{ clientId, contractId }] = waybills;
    if (!clientId || waybills.some((w) => w.clientId !== clientId)) {
      throw new BadRequestException('Choisissez des lettres de voiture rattachées au même client');
    }
    const lines = waybills.map(({ id, number, mission, scannedAt, loadingMeters }) => {
      const trip = mission ? `Transport ${mission.pickupCity} - ${mission.deliveryCity}` : 'Transport';
      const date = formatDay(today(mission?.deliveredAt ?? scannedAt));
      return {
        waybillId: id,
        designation: `${trip}${number ? ` (CMR ${number})` : ''} du ${date}`,
        quantity: 1,
        unitPriceHt: 0,
        vatRate: 20,
        loadingMeters: (loadingMeters ?? mission?.loadingMeters)?.toNumber() ?? null,
      };
    });
    const sameContract = waybills.every((w) => w.contractId === contractId);
    return this.create({ clientId, contractId: sameContract ? contractId : null, lines }, actor);
  }

  async update(id: string, { seenAt, ...dto }: UpdateInvoiceDto, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockDraft(tx, id);
      assertSeen(seenAt, before.updatedAt);
      const { lines, ...fields } = dto;
      if (before.type === 'CREDIT_NOTE') {
        if (dto.clientId || dto.contractId || lines?.some((l) => l.waybillId)) {
          throw new BadRequestException('Avoir : seules les lignes (sans lettre de voiture) sont modifiables');
        }
      } else {
        await this.checkContent(tx, {
          clientId: dto.clientId ?? before.clientId,
          contractId: dto.contractId === undefined ? before.contractId : dto.contractId,
          lines: lines ?? before.lines,
        }, id);
      }
      if (lines) await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
      const after = await tx.invoice.update({
        where: { id },
        data: { ...fields, ...(lines ? { ...(await this.totals(tx, before.creditedInvoiceId, lines)), lines: { create: withPositions(lines) } } : {}) },
        include: { lines: true },
      });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Invoice', entityId: id, before, after }, tx);
    });
    return this.get(id);
  }

  /** Un brouillon n'a pas de numéro : sa suppression ne crée pas de trou. */
  async remove(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockDraft(tx, id);
      await tx.invoice.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: 'Invoice', entityId: id, before }, tx);
      if (before.quoteId) {
        // Le devis peut être converti de nouveau
        const quote = await tx.quote.update({ where: { id: before.quoteId }, data: { status: 'ACCEPTED' } });
        const entry = { entity: 'Quote', entityId: quote.id, before: { status: 'CONVERTED' }, after: { status: quote.status } };
        await this.audit.log({ actor, action: 'UPDATE', ...entry }, tx);
      }
    });
  }

  /** Brouillon d'avoir, total ou partiel, sur une facture émise. */
  async createCreditNote(id: string, dto: CreditNoteDto, actor: AuthUser) {
    const invoice = await this.get(id);
    if (invoice.type !== 'INVOICE' || invoice.status !== 'ISSUED') {
      throw new ConflictException('Un avoir se fait sur une facture émise');
    }
    const lines = dto.lines ?? invoice.lines.map((line) => ({
      designation: line.designation,
      quantity: line.quantity.toNumber(),
      unit: line.unit,
      unitPriceHt: line.unitPriceHt.toNumber(),
      vatRate: line.vatRate.toNumber(),
      loadingMeters: line.loadingMeters?.toNumber() ?? null,
    }));
    const { clientId, contractId, vatExemptionNote } = invoice;
    const creditId = await this.prisma.$transaction(async (tx) => {
      const { key, known } = await this.alreadySent(tx, dto.requestId, actor);
      if (known) return known;
      return this.createDraft(tx, { clientId, contractId, vatExemptionNote, lines }, actor, {
        type: 'CREDIT_NOTE',
        creditedInvoiceId: id,
        creditReason: dto.reason,
        requestId: key,
      });
    });
    return this.get(creditId);
  }

  // ---------- émission ----------

  /**
   * Numéro, date, PDF définitif et gel du client, en une seule transaction : si une étape échoue,
   * le numéro n'est pas consommé. `on` : toujours le jour même, sauf pour les données de démonstration.
   * `seenAt` : version affichée à la personne qui émet ; modifiée depuis, l'émission est refusée.
   */
  async issue(id: string, actor: AuthUser, { on, seenAt }: { on?: Date; seenAt?: string } = {}) {
    // Lus avant la transaction : dedans, ils demanderaient une deuxième connexion à la base (test « transactions »)
    const [company, { invoiceFooter }] = await Promise.all([this.settings.company(), this.settings.templates()]);
    await this.files.transaction(actor, async (tx, files) => {
      const draft = await this.lockDraft(tx, id);
      assertSeen(seenAt, draft.updatedAt);
      const { lines } = draft;
      const isCredit = draft.type === 'CREDIT_NOTE';
      if (isCredit) await this.lockIssued(tx, draft.creditedInvoiceId!); // d'autres avoirs ont pu être émis depuis le brouillon
      const before = { ...draft, ...(await this.totals(tx, draft.creditedInvoiceId, lines)) };
      if (!lines.length || before.totalTtc.lte(0)) throw new BadRequestException('Le total de la facture est nul');
      const unpriced = lines.find((line) => line.waybillId && line.unitPriceHt.isZero());
      if (unpriced) throw new BadRequestException(`Prix manquant : ${unpriced.designation}`);
      if (lines.some((line) => line.vatRate.isZero()) && !before.vatExemptionNote?.trim()) {
        throw new BadRequestException('TVA à 0 % : indiquez la mention d’exonération (vatExemptionNote)');
      }
      const missing = isProduction() ? missingCompanyFields(company) : []; // la démonstration garde « À COMPLÉTER » bien visible
      if (missing.length) throw new ConflictException(`Informations de la société à compléter avant d'émettre (Paramètres › Société) : ${missing.join(', ')}`);
      if (isCredit) await this.applyCredit(tx, before.creditedInvoiceId!, before.totalTtc, actor);

      const { client, contract } = await tx.invoice.findUniqueOrThrow({
        where: { id },
        select: { client: true, contract: true },
      });
      // Lue une fois son tour venu : à minuit, les numéros et les dates restent dans le même ordre
      await lockKey(tx, 'invoice-number');
      const issueDate = on ?? today();
      const number = await nextNumber(tx, isCredit ? 'AV' : 'F', issueDate);
      const invoice = await tx.invoice.update({
        where: { id },
        data: {
          number,
          issueDate,
          status: 'ISSUED',
          totalHt: before.totalHt,
          totalVat: before.totalVat,
          totalTtc: before.totalTtc,
          vatRates: before.vatRates,
          dueDate: isCredit ? null : addDays(issueDate, contract?.paymentTermsDays ?? client.paymentTermsDays),
          clientSnapshot: { ...billedClient(client) },
        },
        include: FOR_PDF,
      });
      const pdf = await renderInvoice(invoice, company, (key) => this.files.content(key), invoiceFooter);
      const pdfId = await files.add({ buffer: pdf, originalname: `${number}.pdf`, size: pdf.length });
      const after = await tx.invoice.update({ where: { id }, data: { pdfId }, include: { lines: true } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Invoice', entityId: id, before: draft, after }, tx);
    });
    return this.get(id);
  }

  /** PDF définitif d'une facture émise, aperçu d'un brouillon. */
  async pdf(id: string) {
    const invoice = await this.prisma.invoice.findUnique({ where: { id }, include: { ...FOR_PDF, pdf: true } });
    if (!invoice) throw new NotFoundException('Facture introuvable');
    if (invoice.pdf) {
      return { filename: invoice.pdf.originalName, content: await this.files.content(invoice.pdf.storageKey) };
    }
    const content = await renderInvoice(invoice, await this.settings.company(), (key) => this.files.content(key), (await this.settings.templates()).invoiceFooter);
    return { filename: 'brouillon.pdf', content };
  }

  async send(id: string, dto: SendDocumentDto, actor: AuthUser) {
    const invoice = await this.get(id);
    if (invoice.status !== 'ISSUED') throw new ConflictException('Émettez la facture avant de l’envoyer');
    const to = dto.to ?? invoice.client.email;
    if (!to) throw new BadRequestException('Ce client n’a pas d’adresse e-mail : indiquez un destinataire');
    const label = invoice.type === 'CREDIT_NOTE' ? "l'avoir" : 'la facture';
    const subject = `${invoice.type === 'CREDIT_NOTE' ? 'Avoir' : 'Facture'} ${invoice.number} - Convoi`;
    const text =
      dto.message ??
      fillTemplate((await this.settings.templates()).invoiceEmail, { document: label, numero: invoice.number ?? '', client: invoice.client.name });
    await this.mail.sendOnce(id, async () => ({ to, subject, text, attachment: await this.pdf(id) }), (doubt) =>
      this.audit.log({ actor, action: 'SEND', entity: 'Invoice', entityId: id, after: { to, subject, ...doubt } }),
    );
    return { sent: true, to };
  }

  // ---------- règlements ----------

  /**
   * Paiement reçu, ou remboursement d'un trop-perçu (`refund`), enregistré en négatif.
   * Un montant supérieur au reste dû est refusé (code `PAYMENT_ABOVE_DUE`), sauf confirmation : le client a vraiment trop payé.
   */
  async addPayment(id: string, { refund, confirmOverpayment, requestId, ...dto }: CreatePaymentDto, actor: AuthUser) {
    const paidOn = toDate(dto.paidOn) as Date;
    if (paidOn > today()) throw new BadRequestException('La date de règlement est dans le futur');
    await this.prisma.$transaction(async (tx) => {
      const key = await requestKey(tx, requestId, actor);
      const invoice = await this.lockIssued(tx, id);
      if (key && (await tx.payment.count({ where: { requestId: key } }))) return; // déjà enregistré : seule la réponse s'était perdue
      const due = withBalance(invoice).balanceDue!;
      if (refund) {
        if (due.gte(0)) throw new ConflictException('Rien à rembourser : cette facture n’a pas de trop-perçu');
        if (due.neg().lt(dto.amount)) throw new ConflictException(`Montant supérieur au trop-perçu (${money(due.neg())})`);
      } else if (due.lt(dto.amount) && !confirmOverpayment) {
        const message = due.gt(0) ? `Montant supérieur au reste dû (${money(due)})` : 'Cette facture n’a plus rien à payer';
        throw new ConflictException({ statusCode: 409, code: 'PAYMENT_ABOVE_DUE', message });
      }
      const payment = await tx.payment.create({ data: { ...dto, amount: refund ? -dto.amount : dto.amount, paidOn, invoiceId: id, requestId: key } });
      await this.audit.log({ actor, action: 'CREATE', entity: 'Payment', entityId: payment.id, after: payment }, tx);
      await this.refreshPayment(tx, id, actor);
    });
    return this.get(id);
  }

  /** Correction d'une erreur de saisie. */
  async removePayment(id: string, paymentId: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockIssued(tx, id);
      const payment = await tx.payment.findFirst({ where: { id: paymentId, invoiceId: id } });
      if (!payment) throw new NotFoundException('Règlement introuvable');
      await tx.payment.delete({ where: { id: paymentId } });
      await this.audit.log({ actor, action: 'DELETE', entity: 'Payment', entityId: paymentId, before: payment }, tx);
      await this.refreshPayment(tx, id, actor);
    });
    return this.get(id);
  }

  // ---------- règles ----------

  /** Même envoi que tout à l'heure (réponse perdue, double-clic) : la facture déjà créée. */
  private async alreadySent(tx: Tx, requestId: string | undefined, actor: AuthUser) {
    const key = await requestKey(tx, requestId, actor);
    const known = key && (await tx.invoice.findUnique({ where: { requestId: key }, select: { id: true } }));
    return { key, known: known ? known.id : undefined };
  }

  private async createDraft(
    tx: Tx,
    { clientId, contractId, vatExemptionNote, lines }: CreateInvoiceDto,
    actor: AuthUser,
    extra: Partial<Prisma.InvoiceUncheckedCreateInput> = {},
  ) {
    const invoice = await tx.invoice.create({
      data: {
        ...extra, clientId, contractId, vatExemptionNote, ...(await this.totals(tx, extra.creditedInvoiceId, lines)), lines: { create: withPositions(lines) },
      },
      include: { lines: true },
    });
    await this.audit.log({ actor, action: 'CREATE', entity: 'Invoice', entityId: invoice.id, after: invoice }, tx);
    return invoice.id;
  }

  /**
   * Totaux d'une facture, ou d'un avoir : celui-ci suit les taux de TVA de la facture d'origine et ce qui reste à créditer.
   * `vatRates` n'est gardé que si l'arrondi d'un des taux diffère du calcul sur les lignes (deux écarts peuvent se compenser dans le total).
   */
  private async totals(tx: Tx, creditedInvoiceId: string | null | undefined, lines: AmountLine[]) {
    if (!creditedInvoiceId) return { ...computeTotals(lines), vatRates: Prisma.DbNull };
    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: creditedInvoiceId },
      select: { vatRates: true, lines: true, creditNotes: { where: { status: 'ISSUED' }, select: { vatRates: true, lines: true } } },
    });
    const rates = creditRates(invoice, invoice.creditNotes, lines);
    const same = vatByRate(lines).every(({ vat }, i) => vat.eq(rates[i].vat)); // mêmes taux, dans le même ordre
    return { ...totalsOf(rates), vatRates: same ? Prisma.DbNull : (freezeRates(rates) as unknown as Prisma.InputJsonValue) };
  }

  /** Client actif, contrat du client, lettres de voiture du client et pas déjà facturées ailleurs. */
  private async checkContent(
    tx: Tx,
    { clientId, contractId, lines }: { clientId: string; contractId?: string | null; lines: { waybillId?: string | null }[] },
    invoiceId?: string,
  ) {
    if (!(await tx.client.count({ where: { id: clientId, isActive: true } }))) {
      throw new NotFoundException('Client introuvable');
    }
    if (contractId && !(await tx.contract.count({ where: { id: contractId, clientId } }))) {
      throw new BadRequestException("Ce contrat n'est pas celui du client");
    }
    const ids = [...new Set(lines.flatMap((line) => line.waybillId ?? []))];
    if (!ids.length) return;
    await lockRows(tx, 'Waybill', ids);
    if ((await tx.waybill.count({ where: { id: { in: ids }, clientId, status: 'ASSIGNED' } })) !== ids.length) {
      throw new BadRequestException('Chaque lettre de voiture doit être affectée au client de la facture');
    }
    const taken = await tx.invoiceLine.count({
      where: { waybillId: { in: ids }, invoiceId: { not: invoiceId }, ...activeInvoiceLine(this.prisma) },
    });
    if (taken) throw new ConflictException('Une lettre de voiture figure déjà sur une autre facture');
  }

  private async lockDraft(tx: Tx, id: string) {
    await lockRows(tx, 'Invoice', [id]);
    const invoice = await tx.invoice.findUnique({ where: { id }, include: { lines: { orderBy: { position: 'asc' } } } });
    if (!invoice) throw new NotFoundException('Facture introuvable');
    if (invoice.status !== 'DRAFT') {
      throw new ConflictException('Facture émise : non modifiable, faites un avoir pour la corriger');
    }
    return invoice;
  }

  private async lockIssued(tx: Tx, id: string) {
    await lockRows(tx, 'Invoice', [id]);
    const invoice = await tx.invoice.findUnique({ where: { id } });
    if (!invoice) throw new NotFoundException('Facture introuvable');
    if (invoice.type !== 'INVOICE' || invoice.status !== 'ISSUED') {
      throw new ConflictException('Opération réservée aux factures émises');
    }
    return invoice;
  }

  /** Les avoirs émis ne dépassent jamais le montant de la facture. */
  private async applyCredit(tx: Tx, invoiceId: string, amount: Prisma.Decimal, actor: AuthUser) {
    const invoice = await this.lockIssued(tx, invoiceId);
    const creditedTtc = invoice.creditedTtc.plus(amount);
    if (creditedTtc.gt(invoice.totalTtc)) {
      const left = invoice.totalTtc.minus(invoice.creditedTtc).toFixed(2);
      throw new ConflictException(`Avoir supérieur au montant restant de la facture (${left.replace('.', ',')} €)`);
    }
    await tx.invoice.update({ where: { id: invoiceId }, data: { creditedTtc } });
    await this.refreshPayment(tx, invoiceId, actor, invoice);
  }

  /** Recalcule le montant réglé et le statut de paiement à partir des règlements et des avoirs. */
  private async refreshPayment(tx: Tx, id: string, actor: AuthUser, initial?: object) {
    const before = await tx.invoice.findUniqueOrThrow({ where: { id }, include: { payments: { orderBy: { paidOn: 'desc' } } } });
    const { payments, ...invoice } = before;
    const paidAmount = payments.reduce((total, p) => total.plus(p.amount), new Prisma.Decimal(0));
    if (paidAmount.gte(MAX_AMOUNT)) throw new BadRequestException('Total des règlements trop élevé : vérifiez les montants saisis');
    const cancelled = invoice.creditedTtc.gte(invoice.totalTtc);
    const settled = paidAmount.plus(invoice.creditedTtc).gte(invoice.totalTtc);
    const paymentStatus: PaymentStatus = cancelled ? 'CREDITED' : settled ? 'PAID' : paidAmount.gt(0) ? 'PARTIAL' : 'UNPAID';
    const paidAt = paymentStatus === 'PAID' ? (payments.find((p) => p.amount.gt(0))?.paidOn ?? null) : null;
    const after = await tx.invoice.update({ where: { id }, data: { paidAmount, paymentStatus, paidAt } });
    await this.audit.log(
      { actor, action: 'UPDATE', entity: 'Invoice', entityId: id, before: initial ?? invoice, after },
      tx,
    );
  }
}

const MAX_AMOUNT = 10_000_000_000; // au-delà, la base refuse
const money = (value: Prisma.Decimal) => `${value.toFixed(2).replace('.', ',')} €`;

/** Reste dû après règlements et avoirs (négatif : trop-perçu à rembourser) ; null hors facture émise. */
function withBalance<
  T extends { type: string; status: string; totalTtc: Prisma.Decimal; creditedTtc: Prisma.Decimal; paidAmount: Prisma.Decimal },
>(invoice: T) {
  const payable = invoice.type === 'INVOICE' && invoice.status === 'ISSUED';
  return { ...invoice, balanceDue: payable ? invoice.totalTtc.minus(invoice.creditedTtc).minus(invoice.paidAmount) : null };
}
