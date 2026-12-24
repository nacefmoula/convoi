import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy,
} from '@nestjs/common';
import { InvoiceReminder, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { daysBetween, formatDay, toDate, today } from '../../common/dates';
import { lockRows } from '../../common/lock';
import {
  FORMAL_NOTICE, RECOVERY_FEE_CENTS, ReminderLevel, daysLate, latePenaltyCents, limitationDate, limitationStep, nextReminder,
} from '../../common/reminders';
import { daysOff } from '../../common/working-days';
import { PrismaService } from '../../prisma/prisma.service';
import { deliveryOf, DELIVERY_SELECT } from '../alerts/invoice-limitation';
import { AuditService } from '../audit/audit.service';
import { BilledClient, billedClient } from '../billing/document-pdf';
import { MailService, MailUnconfirmed } from '../billing/mail.service';
import { FilesService } from '../files/files.service';
import { InvoicesService } from '../invoices/invoices.service';
import { ReminderSettings } from '../settings/reminders';
import { SettingsService } from '../settings/settings.service';
import { fillTemplate } from '../settings/templates';
import { FormalNoticeDto, ListRemindersDto, SendReminderDto } from './reminders.dto';
import { renderFormalNotice } from './formal-notice-pdf';

type Tx = Prisma.TransactionClient;
type Actor = AuthUser | { id: null; ip: null };

const SYSTEM: Actor = { id: null, ip: null };
/** Envois automatiques : jours ouvrés, de 8 h à 18 h (heure de Paris), vérifiés toutes les demi-heures. */
const AUTOMATIC_EVERY_MS = 30 * 60_000;
const OPEN_HOUR = 8;
const CLOSE_HOUR = 18;
/** Au-delà, un envoi automatique refusé attend une décision du bureau. */
const MAX_AUTOMATIC_ATTEMPTS = 3;
/** Un envoi encore en cours après ce délai a été interrompu. */
const SENDING_MS = 2 * 60_000;

const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
/** Montant pour un e-mail ou un courrier : espaces ordinaires (celles d'Intl s'affichent mal dans certaines messageries). */
export const formatCents = (cents: number) => euros.format(cents / 100).replace(/[\u00a0\u202f]/g, ' ');
const toCents = (value: Prisma.Decimal) => value.times(100).toDecimalPlaces(0).toNumber();

const INVOICE = {
  client: true,
  reminders: { orderBy: { level: 'asc' }, include: { createdBy: { select: { firstName: true, lastName: true } } } },
  creditNotes: { where: { status: 'DRAFT' }, select: { id: true } },
  lines: DELIVERY_SELECT,
} satisfies Prisma.InvoiceInclude;
type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof INVOICE }>;

@Injectable()
export class RemindersService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RemindersService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly invoices: InvoicesService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.scheduled().catch((e) => this.logger.error(e)), AUTOMATIC_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  // ---------- lecture ----------

  /** Factures échues qui restent à payer, de la plus en retard à la moins en retard. */
  async list({ view = 'ALL', clientId }: ListRemindersDto) {
    const [settings, rows] = await Promise.all([this.settings.reminders(), this.overdue(clientId)]);
    const day = today();
    const items = rows.map((row) => summary(row, settings, day));
    const state = (item: (typeof items)[number]) => (item.disputedAt ? 'DISPUTE' : item.next?.ready || item.toCheck ? 'READY' : 'WAITING');
    const counts = { ALL: items.length, READY: 0, WAITING: 0, DISPUTE: 0 };
    for (const item of items) counts[state(item)]++;
    return {
      automatic: settings.automatic,
      counts,
      toCheck: items.filter((i) => i.toCheck).length,
      totalDueCents: items.reduce((sum, i) => sum + i.balanceDueCents, 0),
      items: view === 'ALL' ? items : items.filter((i) => state(i) === view),
    };
  }

  /** Une facture : historique, niveaux avec leur texte prêt à relire, montants indicatifs. */
  async forInvoice(invoiceId: string) {
    const [settings, row] = await Promise.all([this.settings.reminders(), this.find(this.prisma, invoiceId)]);
    const day = today();
    const base = summary(row, settings, day);
    const penaltyCents = latePenaltyCents(base.balanceDueCents, settings.penaltyRate, base.daysLate);
    const values = variables(row, base.balanceDueCents, base.daysLate);
    return {
      ...base,
      email: row.client.email,
      penaltyRate: settings.penaltyRate,
      penaltyCents,
      feeCents: RECOVERY_FEE_CENTS,
      draftCreditNotes: row.creditNotes.length,
      levels: settings.levels.map((level) => {
        const done = row.reminders.find((r) => r.level === level.level);
        return {
          level: level.level,
          name: level.name,
          days: level.days,
          status: done?.status ?? null,
          refusal: refusal(row, level, base.balanceDueCents, base.daysLate),
          subject: fillTemplate(level.subject, values),
          body: fillTemplate(level.body, values),
        };
      }),
      history: row.reminders.map((r) => ({ ...present(r, settings), body: r.body, createdBy: r.createdBy })),
    };
  }

  // ---------- envoi ----------

  /** Envoi validé par le bureau (niveaux 1 à 3). */
  async send(invoiceId: string, dto: SendReminderDto, actor: AuthUser) {
    await this.deliver(invoiceId, dto.level, actor, dto);
    return this.forInvoice(invoiceId);
  }

  /**
   * En deux temps, facture verrouillée à chaque fois :
   * 1. la relance est réservée (une par niveau, contrainte unique) ; elle reste « envoi en cours » si le serveur s'arrête ensuite ;
   * 2. le reste dû est relu, le message part, la relance devient « envoyée ». Un règlement saisi au même moment attend la fin de l'envoi.
   * Elle ne redevient possible que si l'on est CERTAIN que rien n'est parti : réponse du serveur d'e-mails perdue = « à vérifier » par le bureau.
   */
  private async deliver(invoiceId: string, level: number, actor: Actor, choice?: SendReminderDto) {
    const attachment = await this.invoices.pdf(invoiceId);
    const settings = await this.settings.reminders();
    const reserved = await this.prisma.$transaction((tx) => this.reserve(tx, settings, invoiceId, level, actor, choice));
    const markSent = async (tx: Tx) => {
      const after = await tx.invoiceReminder.update({ where: { id: reserved.id }, data: { status: 'SENT', sentAt: new Date(), error: null } });
      await this.audit.log({ actor, action: 'SEND', entity: 'InvoiceReminder', entityId: reserved.id, after }, tx);
    };
    let gone = false;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await lockRows(tx, 'Invoice', [invoiceId]);
          const row = await this.find(tx, invoiceId);
          const due = balanceCents(row);
          if (row.disputedAt || due !== reserved.amountDueCents) throw new BalanceChanged(due);
          await this.mail.send({ to: reserved.toEmail!, subject: reserved.subject, text: reserved.body, attachment });
          gone = true;
          await markSent(tx);
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    } catch (error) {
      // Message accepté, mais la base n'a pas pu l'écrire (envoi trop long) : on réessaie, et sinon la relance reste « à vérifier »
      if (gone) return this.prisma.$transaction(markSent);
      await this.release(reserved, error, actor);
      if (error instanceof BalanceChanged) throw balanceChanged(error.due);
      throw error;
    }
  }

  private async reserve(tx: Tx, settings: ReminderSettings, invoiceId: string, level: number, actor: Actor, choice?: SendReminderDto): Promise<InvoiceReminder> {
    await lockRows(tx, 'Invoice', [invoiceId]);
    const row = await this.find(tx, invoiceId);
    const { rule, due, late } = check(row, settings, level, choice?.balanceDueCents);
    const to = choice?.to ?? row.client.email;
    if (!to) throw new BadRequestException('Ce client n’a pas d’adresse e-mail : indiquez un destinataire');
    const values = variables(row, due, late);
    const penaltyCents = choice?.withPenalties ? latePenaltyCents(due, settings.penaltyRate, late) : null;
    const feeCents = choice?.withFee ? RECOVERY_FEE_CENTS : null;
    const amounts = sumsDue(row.number!, due, penaltyCents, feeCents, settings.penaltyRate, late);
    const supplement = penaltyCents || feeCents ? `\n\nDétail des sommes dues :\n${amounts.map((a) => `- ${a.label} : ${a.value}`).join('\n')}` : '';
    const previous = row.reminders.find((r) => r.level === level);
    const data = {
      status: 'SENDING' as const,
      automatic: !choice,
      toEmail: to,
      subject: choice?.subject.trim() ?? fillTemplate(rule.subject, values),
      body: (choice?.body.trim() ?? fillTemplate(rule.body, values)) + supplement,
      daysLate: late,
      amountDueCents: due,
      penaltyCents,
      feeCents,
      error: null,
      createdById: actor.id,
    };
    const saved = previous
      ? await tx.invoiceReminder.update({ where: { id: previous.id }, data: { ...data, attempts: { increment: 1 } } })
      : await tx.invoiceReminder.create({ data: { ...data, invoiceId, level, attempts: 1 } });
    await this.audit.log({ actor, action: previous ? 'UPDATE' : 'CREATE', entity: 'InvoiceReminder', entityId: saved.id, after: saved }, tx);
    return saved;
  }

  /** Rien n'est parti : la relance redevient possible, avec la raison de l'échec. Dans le doute, elle reste « à vérifier » (SENDING). */
  private async release(reserved: InvoiceReminder, error: unknown, actor: Actor) {
    const status = error instanceof MailUnconfirmed ? 'SENDING' : 'FAILED';
    const message = error instanceof BalanceChanged ? 'Le reste dû a changé juste avant l’envoi : rien n’est parti' : error instanceof Error ? error.message : 'Envoi refusé';
    await this.prisma.$transaction(async (tx) => {
      const after = await tx.invoiceReminder.update({ where: { id: reserved.id }, data: { status, error: message.slice(0, 300) } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'InvoiceReminder', entityId: reserved.id, before: reserved, after }, tx);
    });
  }

  /** Projet de mise en demeure : un PDF à relire, signer et poster. Refaisable tant qu'il n'est pas indiqué comme envoyé. */
  async formalNotice(invoiceId: string, dto: FormalNoticeDto, actor: AuthUser) {
    const [invoicePdf, settings, company] = await Promise.all([this.invoices.pdf(invoiceId), this.settings.reminders(), this.settings.company()]);
    await this.files.transaction(actor, async (tx, files) => {
      await lockRows(tx, 'Invoice', [invoiceId]);
      const row = await this.find(tx, invoiceId);
      const { due, late } = check(row, settings, FORMAL_NOTICE, dto.balanceDueCents);
      const penaltyCents = dto.withPenalties ? latePenaltyCents(due, settings.penaltyRate, late) : null;
      const feeCents = dto.withFee ? RECOVERY_FEE_CENTS : null;
      const pdf = await renderFormalNotice({
        company,
        client: (row.clientSnapshot as unknown as BilledClient | null) ?? billedClient(row.client),
        day: today(),
        subject: dto.subject.trim(),
        body: dto.body.trim(),
        amounts: sumsDue(row.number!, due, penaltyCents, feeCents, settings.penaltyRate, late),
        invoiceNumber: row.number!,
      }, invoicePdf.content);
      const letterId = await files.add({ buffer: pdf, originalname: `projet-mise-en-demeure-${row.number}.pdf`, size: pdf.length });
      const before = row.reminders.find((r) => r.level === FORMAL_NOTICE);
      const data = {
        status: 'PREPARED' as const, subject: dto.subject.trim(), body: dto.body.trim(), daysLate: late, amountDueCents: due, penaltyCents, feeCents, letterId, createdById: actor.id,
      };
      const after = before
        ? await tx.invoiceReminder.update({ where: { id: before.id }, data })
        : await tx.invoiceReminder.create({ data: { ...data, invoiceId, level: FORMAL_NOTICE } });
      if (before) await files.remove(before.letterId);
      await this.audit.log({ actor, action: before ? 'UPDATE' : 'CREATE', entity: 'InvoiceReminder', entityId: after.id, before, after }, tx);
    });
    return this.forInvoice(invoiceId);
  }

  /** Le bureau a posté la mise en demeure : elle ne peut plus être refaite. */
  async posted(id: string, sentOn: string, actor: AuthUser) {
    const on = toDate(sentOn) as Date;
    if (on > today()) throw new BadRequestException('La date d’envoi est dans le futur');
    return this.change(id, actor, (reminder) => {
      if (reminder.level !== FORMAL_NOTICE || reminder.status !== 'PREPARED') throw new ConflictException('Seul un projet de mise en demeure se marque comme envoyé');
      if (daysBetween(today(reminder.createdAt), on) < 0) throw new BadRequestException('Cette date est antérieure à la préparation du courrier');
      return { status: 'SENT', sentAt: on };
    });
  }

  /** Envoi interrompu (logiciel arrêté au milieu, ou réponse du serveur d'e-mails perdue) : seul le bureau peut dire si le message est parti. */
  async resolve(id: string, sent: boolean, actor: AuthUser) {
    // Sans attendre le verrou de la facture, que garde un envoi en cours
    const current = await this.prisma.invoiceReminder.findUnique({ where: { id } });
    if (current?.status === 'SENDING' && !unsure(current)) throw new ConflictException('L’envoi est encore en cours : attendez quelques secondes');
    return this.change(id, actor, (reminder) => {
      if (reminder.status !== 'SENDING') throw new ConflictException('Cette relance n’attend pas de vérification');
      return sent ? { status: 'SENT', sentAt: reminder.updatedAt, error: null } : { status: 'FAILED', error: 'Envoi interrompu, non reçu par le client' };
    });
  }

  private async change(id: string, actor: AuthUser, work: (reminder: InvoiceReminder) => Prisma.InvoiceReminderUncheckedUpdateInput) {
    const { invoiceId } = await this.prisma.$transaction(async (tx) => {
      const found = await tx.invoiceReminder.findUnique({ where: { id }, select: { invoiceId: true } });
      if (!found) throw new NotFoundException('Relance introuvable');
      await lockRows(tx, 'Invoice', [found.invoiceId]);
      const before = await tx.invoiceReminder.findUniqueOrThrow({ where: { id } });
      const after = await tx.invoiceReminder.update({ where: { id }, data: work(before) });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'InvoiceReminder', entityId: id, before, after }, tx);
      return after;
    });
    return this.forInvoice(invoiceId);
  }

  // ---------- litige ----------

  /** Litige ouvert (motif) ou refermé (null) : aucune relance pendant ce temps, la prescription continue de courir. */
  async dispute(invoiceId: string, reason: string | null, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'Invoice', [invoiceId]);
      const before = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!before) throw new NotFoundException('Facture introuvable');
      if (before.type !== 'INVOICE' || before.status !== 'ISSUED') throw new ConflictException('Un litige se signale sur une facture émise');
      if (!reason && !before.disputedAt) throw new ConflictException('Aucun litige en cours sur cette facture');
      const data = reason ? { disputedAt: before.disputedAt ?? new Date(), disputeReason: reason.trim() } : { disputedAt: null, disputeReason: null };
      const after = await tx.invoice.update({ where: { id: invoiceId }, data });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Invoice', entityId: invoiceId, before, after }, tx);
    });
    return this.forInvoice(invoiceId);
  }

  // ---------- envoi automatique (option, désactivée par défaut) ----------

  private async scheduled() {
    const now = new Date();
    const day = today(now);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(now));
    if (hour < OPEN_HOUR || hour >= CLOSE_HOUR || daysOff(day, day).length) return;
    if ((await this.settings.reminders()).automatic) await this.runAutomatic();
  }

  /** Envoie les relances ouvertes aujourd'hui, une par une. Jamais la mise en demeure. */
  async runAutomatic() {
    if (!(await this.settings.reminders()).automatic) throw new ConflictException('L’envoi automatique est désactivé (Paramètres › Relances)');
    if (this.running) throw new ConflictException('Un envoi automatique est déjà en cours');
    this.running = true;
    const result = { sent: 0, failed: 0, waiting: 0 };
    try {
      const settings = await this.settings.reminders();
      for (const row of await this.overdue()) {
        const { next, disputedAt } = summary(row, settings, today());
        // Un envoi dont on ne sait pas s'il est parti attend la réponse du bureau : pas de niveau suivant d'ici là
        if (!next?.ready || disputedAt || row.reminders.some((r) => r.status === 'SENDING')) continue;
        const attempts = row.reminders.find((r) => r.level === next.level)?.attempts ?? 0;
        if (next.level === FORMAL_NOTICE || !row.client.email || attempts >= MAX_AUTOMATIC_ATTEMPTS) {
          result.waiting++;
          continue;
        }
        try {
          await this.deliver(row.id, next.level, SYSTEM);
          result.sent++;
        } catch (error) {
          result.failed++;
          this.logger.warn(`Relance automatique non envoyée (facture ${row.number}) : ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } finally {
      this.running = false;
    }
    return result;
  }

  private overdue(clientId?: string) {
    return this.prisma.invoice.findMany({
      where: { type: 'INVOICE', status: 'ISSUED', paymentStatus: { in: ['UNPAID', 'PARTIAL'] }, dueDate: { lt: today() }, clientId },
      include: INVOICE,
      orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
    });
  }

  private async find(db: Tx | PrismaService, id: string): Promise<InvoiceRow> {
    const row = await db.invoice.findUnique({ where: { id }, include: INVOICE });
    if (!row) throw new NotFoundException('Facture introuvable');
    if (row.type !== 'INVOICE' || row.status !== 'ISSUED') throw new ConflictException('Seule une facture émise se relance');
    return row;
  }
}

// ---------- règles ----------

class BalanceChanged extends Error {
  constructor(readonly due: number) {
    super('BALANCE_CHANGED');
  }
}
const balanceChanged = (due: number) =>
  new ConflictException({
    statusCode: 409,
    code: 'BALANCE_CHANGED',
    message: due > 0 ? `Le reste dû a changé (${formatCents(due)}) : relisez le message avant de l’envoyer` : 'Cette facture vient d’être réglée : rien n’a été envoyé',
  });

const balanceCents = (row: Pick<InvoiceRow, 'totalTtc' | 'creditedTtc' | 'paidAmount'>) => toCents(row.totalTtc.minus(row.creditedTtc).minus(row.paidAmount));

/** Pourquoi ce niveau ne peut pas partir aujourd'hui ; null s'il est possible. */
function refusal(row: InvoiceRow, level: ReminderLevel, due: number, late: number): string | null {
  if (due <= 0) return Number(row.creditedTtc) >= Number(row.totalTtc) ? 'Facture annulée par un avoir' : 'Facture entièrement réglée';
  if (row.disputedAt) return 'Litige en cours : relances suspendues';
  const done = row.reminders.find((r) => r.level === level.level);
  if (done?.status === 'SENT') return `Déjà envoyée le ${formatDay(today(done.sentAt ?? done.createdAt))}`;
  if (done?.status === 'SENDING') return 'Envoi en cours ou interrompu : vérifiez avant de recommencer';
  if (row.reminders.some((r) => r.level > level.level && r.status !== 'FAILED')) return 'Un niveau plus ferme a déjà été utilisé';
  if (late < level.days) return `Possible à partir de ${level.days} jours de retard`;
  return null;
}

/** Vérifications communes, facture verrouillée. */
function check(row: InvoiceRow, settings: ReminderSettings, level: number, seen?: number) {
  const rule = settings.levels.find((l) => l.level === level)!;
  const due = balanceCents(row);
  const late = daysLate(row.dueDate, today());
  const reason = refusal(row, rule, due, late);
  if (reason) throw new ConflictException(reason);
  if (seen !== undefined && seen !== due) throw balanceChanged(due);
  return { rule, due, late };
}

const variables = (row: InvoiceRow, due: number, late: number): Record<string, string> => ({
  client: row.client.name,
  numero: row.number ?? '',
  date: formatDay(row.issueDate!),
  echeance: formatDay(row.dueDate!),
  retard: `${late} jour${late > 1 ? 's' : ''}`,
  montant: formatCents(due),
  total: formatCents(toCents(row.totalTtc)),
});

function sumsDue(number: string, due: number, penalty: number | null, fee: number | null, rate: number, late: number) {
  const lines = [{ label: `Reste dû sur la facture ${number}`, value: formatCents(due) }];
  if (penalty) lines.push({ label: `Pénalités de retard (${String(rate).replace('.', ',')} % par an, ${late} jours)`, value: formatCents(penalty) });
  if (fee) lines.push({ label: 'Indemnité forfaitaire pour frais de recouvrement', value: formatCents(fee) });
  if (lines.length > 1) lines.push({ label: 'Total', value: formatCents(due + (penalty ?? 0) + (fee ?? 0)) });
  return lines;
}

const present = (r: InvoiceReminder, settings: ReminderSettings) => ({
  id: r.id,
  level: r.level,
  name: settings.levels[r.level - 1].name,
  status: r.status,
  automatic: r.automatic,
  toEmail: r.toEmail,
  subject: r.subject,
  amountDueCents: r.amountDueCents,
  penaltyCents: r.penaltyCents,
  feeCents: r.feeCents,
  error: r.error,
  sentAt: r.sentAt,
  createdAt: r.createdAt,
  letterId: r.letterId,
});

/** On ne sait pas si le message est parti : réponse du serveur d'e-mails perdue, ou envoi arrêté en route (un envoi normal prend quelques secondes). */
const unsure = (r: InvoiceReminder) => r.status === 'SENDING' && (r.error !== null || Date.now() - r.updatedAt.getTime() > SENDING_MS);

function summary(row: InvoiceRow, settings: ReminderSettings, day: Date) {
  const due = balanceCents(row);
  const last = [...row.reminders].reverse().find((r) => r.status !== 'FAILED');
  const next = row.dueDate && due > 0 ? nextReminder(row.dueDate, settings.levels, row.reminders, (d) => today(d)) : null;
  const delivery = deliveryOf(row);
  return {
    id: row.id,
    number: row.number!,
    client: { id: row.client.id, name: row.client.name, email: row.client.email },
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    daysLate: daysLate(row.dueDate, day),
    totalTtcCents: toCents(row.totalTtc),
    balanceDueCents: due,
    disputedAt: row.disputedAt,
    disputeReason: row.disputeReason,
    last: last ? present(last, settings) : null,
    failed: row.reminders.some((r) => r.status === 'FAILED'),
    toCheck: row.reminders.some(unsure),
    next: next && { level: next.level, name: settings.levels[next.level - 1].name, on: next.on, ready: next.on <= day },
    limitation: delivery && { from: delivery.from, delivered: delivery.known, on: limitationDate(delivery.from), step: due > 0 ? limitationStep(delivery.from, day) : null },
  };
}
