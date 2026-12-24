import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PennylaneItem, Prisma } from '@prisma/client';
import { textKey } from '../../common/text-key';
import { AuthUser } from '../../common/auth/auth-user';
import { formatDay, toDate, today } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { scanToPdf } from '../billing/scans';
import { FilesService } from '../files/files.service';
import { SettingsService } from '../settings/settings.service';
import { ListPennylaneDto, SendToPennylaneDto } from './pennylane.dto';
import { chargeDigest, chargePayload, customerPayload, invoicePayload, remoteCents, siren } from './pennylane-payload';
import { PENNYLANE_DEFAULTS, PennylaneSettings, PennylaneSettingsDto } from './pennylane-settings';
import { PennylaneClient, PennylaneCompany, PennylaneError, RemoteContact, RemoteInvoice } from './pennylane.client';

const KEY = 'pennylane';
const ENTITY = 'PennylaneItem';
const SYSTEM = { id: null, ip: null };
const TICK_MS = 60_000;
/** Attente avant chaque nouvel essai, en minutes. Au-delà, le document passe « en erreur ». */
const RETRY_MINUTES = [1, 5, 15, 60, 180, 360, 720];
/** Un envoi interrompu (arrêt du serveur) est repris après ce délai, toujours en recherchant d'abord l'existant. */
const ABANDONED_MS = 10 * 60_000;
/**
 * Réponse perdue pendant une création : la recherche de Pennylane peut avoir du retard sur ce qu'il vient d'enregistrer.
 * On attend ce délai avant de rechercher puis de renvoyer, même si quelqu'un clique sur « Renvoyer ».
 */
const SETTLE_MS = 5 * 60_000;
const COMPANY_CHECK_MS = 60 * 60_000;
const PAYMENT_READ_MS = 20 * 60 * 60_000;
const TODO_LIMIT = 5_000;
/** Jeton refusé : inutile d'insister chaque minute. */
const REFUSED_PAUSE_MS = 10 * 60_000;

const INVOICE = {
  client: true,
  creditedInvoice: { select: { id: true, number: true, issueDate: true, pennylane: { select: { status: true, remoteId: true } } } },
  pdf: { select: { storageKey: true } },
  lines: { orderBy: { position: 'asc' } },
} satisfies Prisma.InvoiceInclude;
type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof INVOICE }>;

const CHARGE = { receipt: true, nature: { select: { label: true } } } satisfies Prisma.ChargeInclude;
type ChargeRow = Prisma.ChargeGetPayload<{ include: typeof CHARGE }>;

const DOCUMENT = {
  invoice: {
    select: {
      id: true, type: true, number: true, issueDate: true, totalTtc: true, paymentStatus: true, paidAmount: true, creditedTtc: true,
      client: { select: { id: true, name: true } },
    },
  },
  charge: { include: CHARGE },
} satisfies Prisma.PennylaneItemInclude;
type ItemRow = Prisma.PennylaneItemGetPayload<{ include: typeof DOCUMENT }>;

/** L'envoi doit attendre un autre document (avoir dont la facture d'origine n'est pas encore partie). */
class WaitingError extends Error {}

const cents = (value: Prisma.Decimal) => value.times(100).toDecimalPlaces(0).toNumber();

/**
 * Envoi des factures, des avoirs et des charges vers Pennylane, en sens unique. Une file en base, traitée un document à la fois :
 * avant chaque envoi, on cherche dans Pennylane si le document y est déjà (coupure au mauvais moment, saisie par le comptable).
 */
@Injectable()
export class PennylaneService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PennylaneService.name);
  private readonly demo: boolean;
  private timer?: NodeJS.Timeout;
  private work?: Promise<void>;
  private again = false;
  private pausedUntil = 0;
  private company?: { value: PennylaneCompany; at: number };
  private problem: { message: string; at: Date } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly settingsStore: SettingsService,
    private readonly client: PennylaneClient,
    config: ConfigService,
  ) {
    // Les données de démonstration ne doivent jamais entrer dans une vraie comptabilité
    this.demo = config.get('DEMO_ONLINE') === 'true' || config.get('DEMO_GPS') === 'true';
  }

  /** Sans jeton (ou en démonstration), le module n'existe pas pour l'utilisateur. */
  get available() {
    return this.client.configured && !this.demo;
  }

  onApplicationBootstrap() {
    if (!this.available) return;
    this.timer = setInterval(() => this.kick(true), TICK_MS);
    this.timer.unref();
    this.kick(true);
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    this.again = false;
    await this.work; // le document en cours se termine : rien n'est laissé à moitié
  }

  // ---------- réglages et connexion ----------

  async settings(): Promise<PennylaneSettings> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: KEY } }))?.value;
    return { ...PENNYLANE_DEFAULTS, ...(value as Partial<PennylaneSettings> | undefined) };
  }

  async status() {
    if (!this.available) return { available: false as const };
    const settings = await this.settings();
    const [groups, todo, noReceipt] = await Promise.all([
      this.prisma.pennylaneItem.groupBy({ by: ['status'], _count: true }),
      this.countTodo(settings),
      settings.charges && settings.startOn ? this.prisma.charge.count({ where: { cancelledAt: null, receiptId: null, spentOn: { gte: toDate(settings.startOn)! } } }) : 0,
    ]);
    const of = (...status: string[]) => groups.filter((g) => status.includes(g.status)).reduce((sum, g) => sum + g._count, 0);
    return {
      available: true as const,
      ...settings,
      counts: { TODO: todo, QUEUE: of('PENDING', 'SENDING'), ERROR: of('ERROR'), SENT: of('SENT') },
      chargesWithoutReceipt: noReceipt,
      reading: await this.prisma.pennylaneItem.count({ where: { ...UNPAID, remoteReadAt: null } }),
      busy: this.work !== undefined,
      problem: this.problem,
    };
  }

  /** Lecture seule : dit quel dossier ouvre le jeton, et s'il correspond à notre société. */
  async test() {
    this.assertAvailable();
    const company = await this.readCompany();
    return { company: { name: company.name, registration: company.registration }, warning: await this.mismatch(company) };
  }

  async setSettings(dto: PennylaneSettingsDto, actor: AuthUser) {
    this.assertAvailable();
    const before = await this.settings();
    let { companyId, companyName } = before;
    if (dto.enabled) {
      const company = await this.readCompany();
      const mismatch = await this.mismatch(company);
      if (mismatch) throw new ConflictException(mismatch);
      if (companyId && companyId !== company.id && (await this.prisma.pennylaneItem.count({ where: { remoteId: { not: null } } }))) {
        throw new ConflictException(`Le jeton ouvre le dossier « ${company.name} », mais des documents ont déjà été envoyés dans « ${companyName} »`);
      }
      if (companyId !== company.id) await this.prisma.pennylaneContact.deleteMany(); // correspondances d'un autre dossier
      ({ id: companyId, name: companyName } = company);
    }
    await this.settingsStore.save(KEY, { ...before, ...dto, companyId, companyName }, actor);
    this.problem = null;
    this.pausedUntil = 0;
    this.kick(true);
    return this.status();
  }

  private async readCompany(): Promise<PennylaneCompany> {
    try {
      const value = await this.client.me();
      this.company = { value, at: Date.now() };
      return value;
    } catch (error) {
      if (error instanceof PennylaneError) throw new BadRequestException(error.message);
      throw error;
    }
  }

  /** Un dossier d'une autre société (SIREN différent) est refusé. SIREN inconnu : l'écran demande de vérifier le nom. */
  private async mismatch(company: PennylaneCompany): Promise<string | null> {
    const own = siren((await this.settingsStore.company()).siret);
    const remote = (company.registration ?? '').replace(/\s/g, '').slice(0, 9);
    if (!own || !remote || own === remote) return null;
    return `Le jeton ouvre le dossier « ${company.name} » (SIREN ${remote}), qui n’est pas celui de votre société (SIREN ${own})`;
  }

  // ---------- lecture ----------

  async list({ view = 'TODO', page, pageSize }: ListPennylaneDto) {
    this.assertAvailable();
    if (view === 'TODO') {
      const [invoices, charges] = await this.todo(await this.settings());
      const rows = [...invoices.map(invoiceRow), ...charges.map(chargeRow)];
      return { items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize };
    }
    const where: Prisma.PennylaneItemWhereInput = { status: view === 'QUEUE' ? { in: ['PENDING', 'SENDING'] } : view };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.pennylaneItem.findMany({
        where,
        include: DOCUMENT,
        orderBy: view === 'SENT' ? { sentAt: 'desc' } : [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.pennylaneItem.count({ where }),
    ]);
    return { items: items.map(itemRow), total, page, pageSize };
  }

  private todoWhere(settings: PennylaneSettings) {
    const from = toDate(settings.startOn);
    if (!from) return null;
    return {
      invoice: { status: 'ISSUED', pdfId: { not: null }, issueDate: { gte: from }, pennylane: null } satisfies Prisma.InvoiceWhereInput,
      charge: { cancelledAt: null, receiptId: { not: null }, spentOn: { gte: from }, pennylane: null } satisfies Prisma.ChargeWhereInput,
    };
  }

  private async countTodo(settings: PennylaneSettings) {
    const where = this.todoWhere(settings);
    if (!where) return 0;
    const [invoices, charges] = await Promise.all([
      this.prisma.invoice.count({ where: where.invoice }),
      settings.charges ? this.prisma.charge.count({ where: where.charge }) : 0,
    ]);
    return invoices + charges;
  }

  /** Factures puis avoirs, dans l'ordre d'émission ; puis charges. */
  private async todo(settings: PennylaneSettings) {
    const where = this.todoWhere(settings);
    if (!where) return [[], []] as [TodoInvoice[], ChargeRow[]];
    return Promise.all([
      this.prisma.invoice.findMany({ where: where.invoice, select: DOCUMENT.invoice.select, orderBy: [{ issueDate: 'asc' }, { type: 'asc' }, { number: 'asc' }], take: TODO_LIMIT }),
      settings.charges ? this.prisma.charge.findMany({ where: where.charge, include: CHARGE, orderBy: [{ spentOn: 'asc' }, { createdAt: 'asc' }], take: TODO_LIMIT }) : [],
    ]);
  }

  // ---------- file d'attente ----------

  async send({ invoiceIds = [], chargeIds = [], all }: SendToPennylaneDto, actor: AuthUser) {
    const settings = await this.assertEnabled();
    const [invoices, charges] = await this.todo(settings);
    const chosenInvoices = all ? invoices : invoices.filter((i) => invoiceIds.includes(i.id));
    const chosenCharges = all ? charges : charges.filter((c) => chargeIds.includes(c.id));
    if (!chosenInvoices.length && !chosenCharges.length) throw new ConflictException('Rien à envoyer : ces documents sont déjà dans la file, ou antérieurs à la date de début');
    const added = await this.enqueue(chosenInvoices.map((i) => i.id), chosenCharges.map((c) => c.id), actor.id);
    await this.audit.log({
      actor, action: 'CREATE', entity: ENTITY,
      after: { documents: [...chosenInvoices.map((i) => i.number), ...chosenCharges.map((c) => `${formatDay(c.spentOn)} ${c.supplier}`)] },
    });
    this.kick();
    return { queued: added };
  }

  /** Une seule ligne par document (contrainte unique) : un double clic n'envoie rien deux fois. */
  private async enqueue(invoiceIds: string[], chargeIds: string[], requestedById: string | null) {
    // Un avoir s'appuie sur sa facture : si elle attend aussi, elle part avec lui, avant lui
    const origins = await this.prisma.invoice.findMany({ where: { id: { in: invoiceIds }, type: 'CREDIT_NOTE' }, select: { creditedInvoiceId: true } });
    const waiting = (await this.todo(await this.settings()))[0].filter((i) => origins.some((o) => o.creditedInvoiceId === i.id)).map((i) => i.id);
    const ids = [...new Set([...waiting, ...invoiceIds])];
    const start = Date.now();
    const { count } = await this.prisma.pennylaneItem.createMany({
      // Une milliseconde d'écart garde l'ordre d'émission
      data: [...ids.map((invoiceId) => ({ invoiceId })), ...chargeIds.map((chargeId) => ({ chargeId }))].map((d, i) => ({ ...d, requestedById, nextAttemptAt: new Date(start + i) })),
      skipDuplicates: true,
    });
    return count;
  }

  /** « Renvoyer » : repart de zéro, sans jamais sauter la recherche de l'existant. */
  async retry(id: string, actor: AuthUser) {
    await this.assertEnabled();
    const item = await this.prisma.pennylaneItem.findUnique({ where: { id }, include: { invoice: { select: { clientId: true } }, charge: { select: { supplierKey: true } } } });
    if (!item) throw new NotFoundException('Envoi introuvable');
    const { count } = await this.prisma.pennylaneItem.updateMany({
      where: { id, status: { in: ['ERROR', 'PENDING'] } },
      // Après une réponse perdue, le même PDF resservira : Pennylane refuse deux documents avec le même fichier
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: settledAt(item), error: null, fileRemoteId: item.uncertainAt ? item.fileRemoteId : null, requestedById: actor.id },
    });
    if (!count) throw new ConflictException(item.status === 'SENT' ? 'Déjà envoyé dans Pennylane' : 'Envoi en cours');
    // La fiche client ou fournisseur a pu être supprimée dans Pennylane : on la recherche de nouveau
    await this.prisma.pennylaneContact.deleteMany({ where: item.invoice ? { clientId: item.invoice.clientId } : { supplierKey: item.charge!.supplierKey } });
    await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before: { status: item.status, error: item.error }, after: { status: 'PENDING' } });
    this.pausedUntil = 0;
    this.kick();
    return { queued: 1 };
  }

  /** Tout ce qui attend un nouvel essai repart maintenant. */
  async runNow() {
    await this.assertEnabled();
    const now = new Date();
    await this.prisma.pennylaneItem.updateMany({
      where: { status: 'PENDING', nextAttemptAt: { gt: now }, OR: [{ uncertainAt: null }, { uncertainAt: { lte: new Date(now.getTime() - SETTLE_MS) } }] },
      data: { nextAttemptAt: now },
    });
    this.pausedUntil = 0;
    this.problem = null;
    this.kick();
    return { started: true };
  }

  /** Relit le statut de paiement des factures pas encore payées dans Pennylane. Nos règlements ne changent jamais. */
  async refreshPayments() {
    await this.assertEnabled();
    const { count } = await this.prisma.pennylaneItem.updateMany({ where: UNPAID, data: { remoteReadAt: null } });
    this.pausedUntil = 0;
    this.kick();
    return { reading: count };
  }

  // ---------- traitement ----------

  /** Une seule tournée à la fois ; une demande arrivée pendant ce temps en relance une. */
  private kick(automatic = false) {
    if (this.work) {
      this.again ||= !automatic;
      return;
    }
    this.work = this.run(automatic)
      .catch((error) => this.logger.error(error))
      .finally(() => {
        this.work = undefined;
        if (this.again) {
          this.again = false;
          this.kick();
        }
      });
  }

  private async run(automatic: boolean) {
    const settings = await this.settings();
    if (!settings.enabled || Date.now() < this.pausedUntil) return;
    if (automatic && settings.automatic) {
      const [invoices, charges] = await this.todo(settings);
      if (invoices.length || charges.length) await this.enqueue(invoices.map((i) => i.id), charges.map((c) => c.id), null);
      const stale = new Date(Date.now() - PAYMENT_READ_MS);
      await this.prisma.pennylaneItem.updateMany({ where: { ...UNPAID, remoteReadAt: { lt: stale } }, data: { remoteReadAt: null } });
    }
    const [waiting, unread] = await Promise.all([this.prisma.pennylaneItem.count({ where: this.claimable() }), this.prisma.pennylaneItem.count({ where: { ...UNPAID, remoteReadAt: null } })]);
    if (!waiting && !unread) return;
    try {
      await this.checkCompany(settings);
      for (let item = await this.claim(); item; item = await this.claim()) await this.process(item);
      await this.readPayments();
      this.problem = null;
    } catch (error) {
      if (!(error instanceof PennylaneError)) throw error;
      this.pausedUntil = Date.now() + (error.retryAfterMs ?? (error.kind === 'AUTH' ? REFUSED_PAUSE_MS : 0));
      this.problem = { message: error.message, at: new Date() };
      this.logger.warn(`Pennylane : ${error.message}`);
    }
  }

  /** Le jeton a pu être changé : on vérifie régulièrement qu'il ouvre toujours le même dossier. */
  private async checkCompany(settings: PennylaneSettings) {
    if (!this.company || Date.now() - this.company.at > COMPANY_CHECK_MS) this.company = { value: await this.client.me(), at: Date.now() };
    if (this.company.value.id !== settings.companyId) {
      throw new PennylaneError(`Le jeton ouvre le dossier « ${this.company.value.name} » au lieu de « ${settings.companyName} » : envois arrêtés`, 'AUTH');
    }
  }

  private claimable(): Prisma.PennylaneItemWhereInput {
    const now = new Date();
    return { OR: [{ status: 'PENDING', nextAttemptAt: { lte: now } }, { status: 'SENDING', claimedAt: { lt: new Date(now.getTime() - ABANDONED_MS) } }] };
  }

  /** Réserve le prochain document. La mise à jour conditionnelle évite que deux serveurs prennent le même. */
  private async claim(): Promise<PennylaneItem | null> {
    for (;;) {
      const next = await this.prisma.pennylaneItem.findFirst({ where: this.claimable(), orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }] });
      if (!next) return null;
      const { count } = await this.prisma.pennylaneItem.updateMany({
        where: { id: next.id, status: next.status, claimedAt: next.claimedAt },
        data: { status: 'SENDING', claimedAt: new Date() },
      });
      if (count) return next;
    }
  }

  /** Erreur de connexion : relancée, la tournée s'arrête. Erreur propre au document : notée, on passe au suivant. */
  private async process(item: PennylaneItem) {
    try {
      const sent = item.invoiceId ? await this.sendInvoice(item) : await this.sendCharge(item);
      if (!sent) return;
      const after = await this.prisma.pennylaneItem.update({
        where: { id: item.id },
        data: { status: 'SENT', sentAt: new Date(), remoteId: sent.remoteId, sentDigest: sent.digest, error: null, claimedAt: null, uncertainAt: null },
      });
      await this.audit.log({ actor: item.requestedById ? { id: item.requestedById, ip: null } : SYSTEM, action: 'SEND', entity: ENTITY, entityId: item.id, after: { document: sent.label, retrouve: sent.found, ...after } });
      // Un avoir attendait peut-être cette facture
      if (item.invoiceId) await this.prisma.pennylaneItem.updateMany({ where: { status: 'PENDING', invoice: { creditedInvoiceId: item.invoiceId } }, data: { nextAttemptAt: new Date() } });
    } catch (error) {
      await this.postpone(item, error);
      if (error instanceof PennylaneError && (error.kind === 'AUTH' || error.kind === 'TEMPORARY')) throw error;
    }
  }

  private async postpone(item: PennylaneItem, error: unknown) {
    const release = (data: Prisma.PennylaneItemUpdateInput) => this.prisma.pennylaneItem.update({ where: { id: item.id }, data: { claimedAt: null, ...data } });
    const message = error instanceof Error ? error.message.slice(0, 500) : String(error);
    if (error instanceof WaitingError) return release({ status: 'PENDING', error: message, nextAttemptAt: new Date(Date.now() + 10 * 60_000) });
    if (error instanceof PennylaneError) {
      if (error.kind === 'AUTH') return release({ status: 'PENDING', error: null });
      if (error.kind === 'PERMANENT') return release({ status: 'ERROR', error: message, attempts: { increment: 1 } });
    } else {
      this.logger.error(error);
    }
    const attempts = item.attempts + 1;
    const wait = RETRY_MINUTES[attempts - 1];
    const uncertain = error instanceof PennylaneError && error.uncertain;
    const mark = uncertain ? { uncertainAt: new Date() } : {};
    const text = uncertain ? `${message}. L’envoi a peut-être abouti : vérification dans 5 minutes, pour éviter un doublon` : error instanceof PennylaneError ? message : 'Erreur interne pendant l’envoi';
    if (!wait) return release({ status: 'ERROR', attempts, error: `${text} (${attempts} essais)`, ...mark });
    const delay = Math.max(wait * 60_000, uncertain ? SETTLE_MS : 0, error instanceof PennylaneError ? (error.retryAfterMs ?? 0) : 0);
    return release({ status: 'PENDING', attempts, error: text, nextAttemptAt: new Date(Date.now() + delay), ...mark });
  }

  // ---------- factures et avoirs ----------

  private async sendInvoice(item: PennylaneItem): Promise<Sent> {
    const invoice = await this.prisma.invoice.findUniqueOrThrow({ where: { id: item.invoiceId! }, include: INVOICE });
    const done = (remote: RemoteInvoice | string, found: boolean): Sent => ({ remoteId: String(typeof remote === 'string' ? remote : remote.id), label: invoice.number!, found });

    const known = await this.findInvoice(invoice);
    if (known) return done(known, true);

    const creditedId = invoice.type === 'CREDIT_NOTE' ? await this.creditedRemoteId(invoice) : null;
    const customerId = await this.customerOf(invoice);
    const fileId = item.fileRemoteId ?? (await this.uploadOnce(item, `${invoice.number}.pdf`, await this.files.content(invoice.pdf!.storageKey)));
    try {
      return done(await this.client.importCustomerInvoice(invoicePayload(invoice, { fileId, customerId, creditedId })), false);
    } catch (error) {
      if (!(error instanceof PennylaneError) || error.kind !== 'CONFLICT') throw error;
      const existing = (await this.findInvoice(invoice)) ?? (await this.fromConflict(error, (id) => this.client.customerInvoice(id), cents(invoice.totalTtc)));
      if (existing) return done(existing, true);
      throw error;
    }
  }

  /** Notre référence d'abord, puis le numéro de facture (import par le comptable, par exemple). */
  private async findInvoice(invoice: InvoiceRow): Promise<RemoteInvoice | null> {
    const own = (await this.client.findCustomerInvoices('external_reference', invoice.id)).find((r) => isOurs(r, invoice.id, false));
    if (own) return own;
    const same = await this.byNumber(invoice.number!);
    if (!same.length) return null;
    const match = same.find((r) => sameAmount(r, cents(invoice.totalTtc)));
    if (match) return match;
    throw new PennylaneError(`Une facture ${invoice.number} existe déjà dans Pennylane avec un autre montant : vérifiez avec votre comptable`, 'PERMANENT');
  }

  private async byNumber(number: string) {
    return (await this.client.findCustomerInvoices('invoice_number', number)).filter((r) => r.invoice_number === number);
  }

  /** Facture d'origine d'un avoir. Absente et trop ancienne pour partir : l'avoir part sans lien, son libellé la cite. */
  private async creditedRemoteId({ creditedInvoice: origin }: InvoiceRow): Promise<string | null> {
    if (origin?.pennylane?.remoteId) return origin.pennylane.remoteId;
    if (origin?.pennylane) throw new WaitingError(`Attend l’envoi de la facture d’origine ${origin.number}`);
    const [remote] = origin?.number ? await this.byNumber(origin.number) : [];
    return remote ? String(remote.id) : null;
  }

  /** Même client dans Pennylane : notre référence, puis le SIREN, puis le nom exact. Créé seulement si rien ne correspond. */
  private async customerOf({ client }: InvoiceRow): Promise<string> {
    const known = await this.prisma.pennylaneContact.findUnique({ where: { clientId: client.id } });
    if (known) return known.remoteId;
    const number = siren(client.siret);
    const byNumber = async () => {
      if (!number) return undefined;
      const found = [...(await this.client.findCustomers('reg_no', number)), ...(await this.client.findCustomers('reg_no', client.siret!))].filter((c) => siren(c.reg_no) === number);
      return found.find((c) => textKey(c.name) === textKey(client.name)) ?? found[0];
    };
    const own = async () => (await this.client.findCustomers('external_reference', client.id)).find((c) => isOurs(c, client.id, textKey(c.name) === textKey(client.name)));
    const search = async () => (await own()) ?? (await byNumber());
    const byName = async () =>
      (await this.client.findCustomers('name', client.name)).find((c) => textKey(c.name) === textKey(client.name) && (!c.reg_no || !number || siren(c.reg_no) === number));
    return this.remember({ clientId: client.id }, (await search()) ?? (await byName()), () => this.client.createCustomer(customerPayload(client.id, client)), search);
  }

  // ---------- charges ----------

  /** null : charge annulée avant d'être partie, elle quitte la file. */
  private async sendCharge(item: PennylaneItem): Promise<Sent | null> {
    const charge = await this.prisma.charge.findUniqueOrThrow({ where: { id: item.chargeId! }, include: CHARGE });
    const done = (remoteId: string, found: boolean): Sent => ({ remoteId, found, label: `${formatDay(charge.spentOn)} ${charge.supplier}`, digest: chargeDigest(charge) });
    const find = async () => (await this.client.findSupplierInvoices('external_reference', charge.id)).find((r) => isOurs(r, charge.id, sameAmount(r, charge.amountTtcCents)));

    const known = await find();
    if (known) return done(String(known.id), true);
    if (charge.cancelledAt) {
      await this.prisma.pennylaneItem.delete({ where: { id: item.id } });
      return null;
    }
    const supplierId = await this.supplierOf(charge);
    const fileId = item.fileRemoteId ?? (await this.uploadOnce(item, `charge-${charge.spentOn.toISOString().slice(0, 10)}-${charge.id.slice(0, 8)}.pdf`, await this.receiptPdf(charge)));
    try {
      return done(await this.client.importSupplierInvoice(chargePayload(charge, { fileId, supplierId })), false);
    } catch (error) {
      if (!(error instanceof PennylaneError) || error.kind !== 'CONFLICT') throw error;
      const existing = (await find()) ?? (await this.fromConflict(error, (id) => this.client.supplierInvoice(id), charge.amountTtcCents));
      if (existing) return done(String(existing.id), true);
      throw error;
    }
  }

  private async supplierOf({ supplier, supplierKey }: ChargeRow): Promise<string> {
    const known = await this.prisma.pennylaneContact.findUnique({ where: { supplierKey } });
    if (known) return known.remoteId;
    const reference = `convoi-${supplierKey}`.slice(0, 200);
    const search = async () => (await this.client.findSuppliers('external_reference', reference)).find((s) => isOurs(s, reference, textKey(s.name) === textKey(supplier)));
    const byName = async () => (await this.client.findSuppliers('name', supplier)).find((s) => textKey(s.name) === textKey(supplier));
    return this.remember({ supplierKey }, (await search()) ?? (await byName()), () => this.client.createSupplier({ name: supplier, external_reference: reference }), search);
  }

  /** Photo du justificatif convertie en PDF ; un PDF part tel quel. */
  async receiptPdf(charge: Pick<ChargeRow, 'receipt' | 'supplier' | 'spentOn'>): Promise<Buffer> {
    const { storageKey, mimeType } = charge.receipt!;
    const content = await this.files.content(storageKey);
    if (mimeType === 'application/pdf') return content;
    return Buffer.from(await (await scanToPdf(content, mimeType, `Justificatif - ${charge.supplier} - ${formatDay(charge.spentOn)}`)).save());
  }

  // ---------- commun ----------

  private async remember(owner: { clientId: string } | { supplierKey: string }, found: RemoteContact | undefined, create: () => Promise<string>, search: () => Promise<RemoteContact | undefined>) {
    let remoteId = found && String(found.id);
    if (!remoteId) {
      try {
        remoteId = await create();
      } catch (error) {
        // Créé entre la recherche et l'envoi
        const existing = error instanceof PennylaneError && error.kind === 'CONFLICT' ? await search() : undefined;
        if (!existing) throw error;
        remoteId = String(existing.id);
      }
    }
    await this.prisma.pennylaneContact.create({ data: { ...owner, remoteId, created: !found } });
    return remoteId;
  }

  /** Le PDF n'est déposé qu'une fois : son identifiant est gardé avant l'étape suivante. */
  private async uploadOnce(item: PennylaneItem, filename: string, content: Buffer): Promise<string> {
    const fileRemoteId = await this.client.upload(filename, content);
    await this.prisma.pennylaneItem.update({ where: { id: item.id }, data: { fileRemoteId } });
    return fileRemoteId;
  }

  /** « A document with ID 2058167880 already exists with such attachment » : ce PDF est déjà dans Pennylane. */
  private async fromConflict(error: PennylaneError, read: (id: string) => Promise<RemoteInvoice>, ttc: number): Promise<RemoteInvoice | null> {
    const id = /\bID\s+(\d+)/.exec(error.message)?.[1];
    if (!id) return null;
    const remote = await read(id).catch((e: unknown) => {
      if (e instanceof PennylaneError && e.kind === 'PERMANENT') return null;
      throw e;
    });
    if (remote && sameAmount(remote, ttc)) return { ...remote, id: Number(id) };
    throw new PennylaneError(`Ce PDF est déjà dans Pennylane (document ${id}) avec d’autres montants : vérifiez avec votre comptable`, 'PERMANENT');
  }

  private async readPayments() {
    for (;;) {
      const item = await this.prisma.pennylaneItem.findFirst({ where: { ...UNPAID, remoteReadAt: null }, orderBy: { sentAt: 'asc' } });
      if (!item) return;
      const remoteReadAt = new Date();
      try {
        const remote = await this.client.customerInvoice(item.remoteId!);
        await this.prisma.pennylaneItem.update({
          where: { id: item.id },
          data: { remoteReadAt, remoteStatus: remote.status ?? null, remotePaid: remote.paid ?? null, remoteDueCents: remoteCents(remote.remaining_amount_with_tax) },
        });
      } catch (error) {
        if (!(error instanceof PennylaneError) || error.kind !== 'PERMANENT') throw error;
        await this.prisma.pennylaneItem.update({ where: { id: item.id }, data: { remoteReadAt, remoteStatus: error.status === 404 ? 'missing' : 'unreadable', remotePaid: null, remoteDueCents: null } });
      }
    }
  }

  private assertAvailable() {
    if (!this.available) throw new NotFoundException('La liaison Pennylane n’est pas installée');
  }

  private async assertEnabled() {
    this.assertAvailable();
    const settings = await this.settings();
    if (!settings.enabled) throw new ConflictException('La liaison Pennylane est désactivée');
    return settings;
  }
}

/** Plus tôt possible sans risquer un doublon. */
const settledAt = (item: { uncertainAt: Date | null }) => new Date(Math.max(Date.now(), item.uncertainAt ? item.uncertainAt.getTime() + SETTLE_MS : 0));

interface Sent {
  remoteId: string;
  label: string;
  /** Retrouvé dans Pennylane : rien n'a été créé. */
  found: boolean;
  digest?: string;
}

/** Factures envoyées dont Pennylane n'a pas encore dit qu'elles sont payées (un avoir ne se paie pas). */
const UNPAID = { status: 'SENT', invoice: { type: 'INVOICE' }, OR: [{ remotePaid: null }, { remotePaid: false }] } satisfies Prisma.PennylaneItemWhereInput;

/**
 * Contrôle de la réponse : si Pennylane ignorait notre filtre, il rendrait tout, et un document serait relié à un autre.
 * `otherwise` : décision quand la réponse ne contient pas la référence.
 */
const isOurs = (remote: { external_reference?: string | null }, reference: string, otherwise: boolean) => (remote.external_reference === undefined ? otherwise : remote.external_reference === reference);

/** Un avoir est négatif dans Pennylane, positif ici. */
const sameAmount = (remote: RemoteInvoice, ttc: number) => Math.abs(remoteCents(remote.currency_amount ?? remote.amount) ?? NaN) === ttc;

// ---------- présentation ----------

type TodoInvoice = Prisma.InvoiceGetPayload<{ select: typeof DOCUMENT.invoice.select }>;

const invoiceRow = (i: TodoInvoice) => ({
  id: i.id,
  itemId: null as string | null,
  kind: i.type as 'INVOICE' | 'CREDIT_NOTE' | 'CHARGE',
  label: i.number!,
  party: i.client.name,
  date: i.issueDate!,
  amountTtcCents: cents(i.totalTtc) * (i.type === 'CREDIT_NOTE' ? -1 : 1),
});
const chargeRow = (c: ChargeRow): ReturnType<typeof invoiceRow> => ({
  id: c.id,
  itemId: null,
  kind: 'CHARGE',
  label: c.nature.label,
  party: c.supplier,
  date: c.spentOn,
  amountTtcCents: c.amountTtcCents,
});

function itemRow(item: ItemRow) {
  const { invoice, charge } = item;
  return {
    ...(invoice ? invoiceRow(invoice) : chargeRow(charge!)),
    itemId: item.id,
    status: item.status,
    error: item.error,
    attempts: item.attempts,
    nextAttemptAt: item.nextAttemptAt,
    sentAt: item.sentAt,
    automatic: item.requestedById === null,
    /** Ce qui a changé ici après l'envoi : Pennylane n'est jamais modifié, le comptable corrige. */
    changed: item.status !== 'SENT' || !charge ? null : charge.cancelledAt ? ('CANCELLED' as const) : item.sentDigest !== null && item.sentDigest !== chargeDigest(charge) ? ('MODIFIED' as const) : null,
    remote: invoice?.type === 'INVOICE' && item.status === 'SENT' ? { status: item.remoteStatus, paid: item.remotePaid, dueCents: item.remoteDueCents, readAt: item.remoteReadAt } : null,
    localPaymentStatus: invoice?.type === 'INVOICE' ? invoice.paymentStatus : null,
  };
}
