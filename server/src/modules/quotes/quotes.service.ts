import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, QuoteStatus } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, formatDay, parisDay, toDate, today } from '../../common/dates';
import { lockRows } from '../../common/lock';
import { assertSeen, requestKey } from '../../common/resend';
import { nextNumber } from '../../common/numbering';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { renderDocument } from '../billing/document-pdf';
import { MailService } from '../billing/mail.service';
import { SendDocumentDto } from '../billing/send.dto';
import { computeTotals } from '../billing/totals';
import { SettingsService } from '../settings/settings.service';
import { fillTemplate } from '../settings/templates';
import { CreateQuoteDto, ListQuotesDto, QuoteLineDto, UpdateQuoteDto } from './quotes.dto';
import { lineProfit, profitOf } from './quote-profit';

const ENTITY = 'Quote';

/** Statuts atteignables à la main ; CONVERTED ne vient que de la conversion. */
const NEXT: Record<QuoteStatus, QuoteStatus[]> = {
  DRAFT: ['SENT'],
  SENT: ['ACCEPTED', 'REFUSED'],
  ACCEPTED: ['REFUSED'],
  REFUSED: ['ACCEPTED'],
  CONVERTED: [],
};

/** Calcul de trajet relié à une ligne : ce qu'il faut pour afficher le prix de revient (interne, jamais dans le PDF). */
const CALCULATION = { select: { id: true, label: true, origin: true, destination: true, totalCostCents: true, createdAt: true } } as const;

const INCLUDE = {
  client: true,
  lines: { orderBy: { position: 'asc' }, include: { costCalculation: CALCULATION } },
  invoice: { select: { id: true, number: true, status: true } },
} satisfies Prisma.QuoteInclude;

const withPositions = (lines: QuoteLineDto[]) => lines.map((line, i) => ({ ...line, position: i + 1 }));

@Injectable()
export class QuotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
  ) {}

  async list({ page, pageSize, ...where }: ListQuotesDto) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.quote.findMany({
        where,
        include: { client: { select: { id: true, name: true } }, invoice: INCLUDE.invoice },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.quote.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  /** Le devis tel que le voit le bureau, avec prix de revient et marge des lignes reliées à un calcul. */
  async get(id: string) {
    const quote = await this.load(id);
    const alertPpm = await this.marginAlertPpm();
    const lines = quote.lines.map(({ costCalculation, ...line }) => ({
      ...line,
      costCalculation,
      profit: costCalculation ? lineProfit(line, costCalculation.totalCostCents, alertPpm) : null,
    }));
    const linked = lines.flatMap((line) => (line.profit ? [line.profit] : []));
    const cost = linked.reduce((sum, p) => sum + p.costCents, 0);
    const price = linked.reduce((sum, p) => sum + p.priceCents, 0);
    return {
      ...quote,
      lines,
      // Sur les seules lignes reliées à un calcul ; `null` si aucune n'est reliée
      profitability: linked.length ? { ...profitOf(cost, price, alertPpm), linkedLines: linked.length, totalLines: lines.length, alertPpm } : null,
    };
  }

  /** Aucun coût ici : le trajet, la marchandise et les mètres de plancher. */
  missions(clientId: string) {
    return this.prisma.mission.findMany({
      where: { clientId, status: { not: 'CANCELLED' } },
      select: { id: true, reference: true, pickupCity: true, deliveryCity: true, pickupAt: true, goods: true, weightKg: true, loadingMeters: true },
      orderBy: { pickupAt: 'desc' },
      take: 50,
    });
  }

  private async load(id: string) {
    const quote = await this.prisma.quote.findUnique({ where: { id }, include: INCLUDE });
    if (!quote) throw new NotFoundException('Devis introuvable');
    return quote;
  }

  /** Seuil d'alerte de marge des paramètres de l'année (ou de la plus récente avant) ; 0 tant qu'aucun n'est saisi. */
  private async marginAlertPpm() {
    const year = Number(parisDay(new Date()).slice(0, 4));
    const settings = await this.prisma.costYearSettings.findFirst({
      where: { year: { lte: year } },
      orderBy: { year: 'desc' },
      select: { marginAlertPpm: true },
    });
    return settings?.marginAlertPpm ?? 0;
  }

  /** Chaque calcul relié doit exister. */
  private async checkCalculations(lines: QuoteLineDto[]) {
    const ids = [...new Set(lines.flatMap((line) => (line.costCalculationId ? [line.costCalculationId] : [])))];
    if (ids.length && (await this.prisma.costCalculation.count({ where: { id: { in: ids } } })) !== ids.length) {
      throw new BadRequestException('Un calcul de trajet relié à une ligne est introuvable');
    }
  }

  async create({ lines, requestId, ...dto }: CreateQuoteDto, actor: AuthUser) {
    const issueDate = today();
    const validUntil = toDate(dto.validUntil) ?? addDays(issueDate, 30);
    this.checkValidity(issueDate, validUntil);
    await this.checkClient(dto.clientId);
    await this.checkCalculations(lines);
    const id = await this.prisma.$transaction(async (tx) => {
      const key = await requestKey(tx, requestId, actor);
      const known = key && (await tx.quote.findUnique({ where: { requestId: key }, select: { id: true } }));
      if (known) return known.id; // déjà créé : seule la réponse s'était perdue
      const quote = await tx.quote.create({
        data: {
          ...dto,
          requestId: key,
          number: await nextNumber(tx, 'D', issueDate),
          issueDate,
          validUntil,
          ...computeTotals(lines),
          lines: { create: withPositions(lines) },
        },
        include: { lines: true },
      });
      await this.audit.log({ actor, action: 'CREATE', entity: ENTITY, entityId: quote.id, after: quote }, tx);
      return quote.id;
    });
    return this.get(id);
  }

  async update(id: string, { lines, seenAt, ...dto }: UpdateQuoteDto, actor: AuthUser) {
    if (dto.clientId) await this.checkClient(dto.clientId);
    if (lines) await this.checkCalculations(lines);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockToChange(tx, id);
      this.checkDraft(before.status);
      assertSeen(seenAt, before.updatedAt);
      const validUntil = toDate(dto.validUntil) ?? undefined;
      this.checkValidity(before.issueDate, validUntil ?? before.validUntil);
      if (lines) await tx.quoteLine.deleteMany({ where: { quoteId: id } });
      const after = await tx.quote.update({
        where: { id },
        data: {
          ...dto,
          validUntil,
          ...(lines ? { ...computeTotals(lines), lines: { create: withPositions(lines) } } : {}),
        },
        include: { lines: true },
      });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
    });
    return this.get(id);
  }

  async remove(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockToChange(tx, id);
      this.checkDraft(before.status);
      await tx.quote.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: ENTITY, entityId: id, before }, tx);
    });
  }

  async setStatus(id: string, status: QuoteStatus, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockToChange(tx, id);
      if (!NEXT[before.status].includes(status)) {
        throw new ConflictException(`Passage de ${before.status} à ${status} impossible`);
      }
      await this.changeStatus(tx, before, status, actor);
    });
    return this.get(id);
  }

  /** Devis accepté => brouillon de facture, à relire puis émettre. */
  async convert(id: string, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const quote = await this.lockToChange(tx, id);
      if (quote.status !== 'ACCEPTED') throw new ConflictException('Seul un devis accepté se convertit en facture');
      const invoice = await tx.invoice.create({
        data: {
          clientId: quote.clientId,
          quoteId: id,
          totalHt: quote.totalHt,
          totalVat: quote.totalVat,
          totalTtc: quote.totalTtc,
          // Le lien vers le calcul de trajet (prix de revient) ne suit jamais sur la facture
          lines: { create: quote.lines.map(({ id: _id, quoteId: _quoteId, costCalculationId: _calculationId, ...line }) => line) },
        },
        include: { lines: true },
      });
      await this.audit.log({ actor, action: 'CREATE', entity: 'Invoice', entityId: invoice.id, after: invoice }, tx);
      await this.changeStatus(tx, quote, 'CONVERTED', actor);
      return invoice;
    });
  }

  /** Pied de page des devis (Paramètres › Modèles de documents) ; vide par défaut. */
  private async footer(): Promise<string[]> {
    const [{ quoteFooter }, company] = await Promise.all([this.settings.templates(), this.settings.company()]);
    const filled = fillTemplate(quoteFooter, { iban: company.iban, bic: company.bic, penalites: company.latePenalty, recouvrement: company.recoveryFee, escompte: company.discountTerms });
    return filled.split('\n').filter((line) => line.trim());
  }

  async pdf(id: string) {
    const quote = await this.load(id);
    const content = await renderDocument({
      title: 'DEVIS',
      number: quote.number,
      details: [['Date', formatDay(quote.issueDate)], ['Valable jusqu’au', formatDay(quote.validUntil)]],
      company: await this.settings.company(),
      client: quote.client,
      // Champs listés un à un : rien du prix de revient ne doit pouvoir passer dans le PDF du client
      lines: quote.lines.map(({ designation, quantity, unit, unitPriceHt, vatRate, loadingMeters }) => ({ designation, quantity, unit, unitPriceHt, vatRate, loadingMeters })),
      totals: quote,
      mentions: [...(quote.notes ? [quote.notes] : []), ...(await this.footer()), 'Bon pour accord (date, signature et cachet) :'],
    });
    return { filename: `${quote.number}.pdf`, content };
  }

  /** Envoie le devis au client ; un brouillon passe à « envoyé ». */
  async send(id: string, dto: SendDocumentDto, actor: AuthUser) {
    const quote = await this.load(id);
    const to = dto.to ?? quote.client.email;
    if (!to) throw new BadRequestException('Ce client n’a pas d’adresse e-mail : indiquez un destinataire');
    const subject = `Devis ${quote.number} - Convoi`;
    const text = dto.message ?? `Bonjour,\n\nVeuillez trouver ci-joint le devis ${quote.number}.\n\nCordialement,\nConvoi`;
    const prepare = async () => {
      const { status, updatedAt } = await this.prisma.$transaction((tx) => this.lock(tx, id)); // laisse finir une modification commencée juste avant
      if (status === 'DRAFT') assertSeen(dto.seenAt, updatedAt);
      return { to, subject, text, attachment: await this.pdf(id) };
    };
    await this.mail.sendOnce(id, prepare, (doubt) => this.prisma.$transaction(async (tx) => {
      const sent = await this.lock(tx, id);
      await this.audit.log({ actor, action: 'SEND', entity: ENTITY, entityId: id, after: { to, subject, ...doubt } }, tx);
      // Même sans confirmation : le client l'a peut-être, son contenu ne doit plus changer sous le même numéro
      if (sent.status === 'DRAFT') await this.changeStatus(tx, sent, 'SENT', actor);
    }));
    return { sent: true, to };
  }

  /** Pour toute modification : refusée pendant que le devis part chez le client. */
  private async lockToChange(tx: Prisma.TransactionClient, id: string) {
    const quote = await this.lock(tx, id);
    if (this.mail.isSending(id)) throw new ConflictException('Ce devis est en cours d’envoi : réessayez dans un instant');
    return quote;
  }

  private async lock(tx: Prisma.TransactionClient, id: string) {
    await lockRows(tx, 'Quote', [id]);
    const quote = await tx.quote.findUnique({ where: { id }, include: { lines: { orderBy: { position: 'asc' } } } });
    if (!quote) throw new NotFoundException('Devis introuvable');
    return quote;
  }

  private async changeStatus(
    tx: Prisma.TransactionClient,
    before: { id: string; status: QuoteStatus },
    status: QuoteStatus,
    actor: AuthUser,
  ) {
    await tx.quote.update({ where: { id: before.id }, data: { status } });
    const entry = { entity: ENTITY, entityId: before.id, before: { status: before.status }, after: { status } };
    await this.audit.log({ actor, action: 'UPDATE', ...entry }, tx);
  }

  private checkDraft(status: QuoteStatus) {
    if (status !== 'DRAFT') throw new ConflictException('Devis déjà envoyé : non modifiable');
  }

  private checkValidity(issueDate: Date, validUntil: Date) {
    if (validUntil < issueDate) throw new BadRequestException('La fin de validité précède la date du devis');
  }

  private async checkClient(id: string) {
    if (!(await this.prisma.client.count({ where: { id, isActive: true } }))) {
      throw new NotFoundException('Client introuvable');
    }
  }
}
