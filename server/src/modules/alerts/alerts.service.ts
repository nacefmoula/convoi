import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { AlertType, Prisma, RequestStatus, Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { daysBetween, today } from '../../common/dates';
import { leaseEnd } from '../../common/lease';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { ListAlertsDto } from './alerts.dto';
import { wantedExpiryAlerts } from './expiry-alerts';
import { wantedLimitationAlerts } from './invoice-limitation';

const ALL = Object.values(AlertType);
const PARC_TYPES: AlertType[] = ['VEHICLE_DOCUMENT', 'BREAKDOWN', 'MAINTENANCE_REQUEST', 'MILEAGE', 'LEASE_END', 'EQUIPMENT_CONTROL'];

/** Types d'alertes consultables par rôle. */
const VISIBLE: Record<Role, AlertType[]> = {
  SUPER_ADMIN: ALL,
  // Une panne peut arrêter une mission : l'exploitation la voit, le parc la traite
  EXPLOITATION: ['SOS', 'GPS_LOST', 'BREAKDOWN', 'DRIVER_DOCUMENT', 'VEHICLE_DOCUMENT'],
  RH: ['DRIVER_DOCUMENT'],
  PARC: PARC_TYPES,
  // La comptabilité voit les fins de contrat (le loyer est dans son prix de revient), sans pouvoir les traiter
  COMPTA: ['LEASE_END', 'INVOICE_LIMITATION'],
  CONDUCTEUR: [],
};

/** Types d'alertes que le rôle peut prendre en charge et clôturer. */
const MANAGEABLE: Record<Role, AlertType[]> = {
  SUPER_ADMIN: ALL,
  EXPLOITATION: ['SOS', 'GPS_LOST'],
  RH: ['DRIVER_DOCUMENT'],
  PARC: PARC_TYPES,
  COMPTA: ['INVOICE_LIMITATION'],
  CONDUCTEUR: [],
};

const URGENT: AlertType[] = ['SOS', 'GPS_LOST'];

const INCLUDE = {
  driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
  truck: { select: { id: true, code: true } },
  photos: { select: { id: true }, orderBy: { createdAt: 'asc' } },
  driverDocument: { select: { id: true, type: true, expiresAt: true } },
  vehicleDocument: {
    select: {
      id: true,
      type: true,
      expiresAt: true,
      truck: { select: { id: true, code: true } },
      trailer: { select: { id: true, code: true } },
    },
  },
  equipment: { select: { id: true, name: true, category: true, nextControlAt: true } },
  invoice: { select: { id: true, number: true } },
  costSheet: {
    select: {
      id: true,
      holding: true,
      lessor: true,
      rentStartDate: true,
      rentMonths: true,
      rentEndDate: true,
      truck: { select: { id: true, code: true } },
      trailer: { select: { id: true, code: true } },
    },
  },
} satisfies Prisma.AlertInclude;

/** Pour le bureau : qui s'en occupe. */
const OFFICE_INCLUDE = {
  ...INCLUDE,
  handledBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.AlertInclude;

const SYSTEM = { id: null, ip: null };

@Injectable()
export class AlertsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AlertsService.name);
  private queue: Promise<unknown> = Promise.resolve();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async onApplicationBootstrap() {
    await this.syncExpiry();
    // Vérification horaire : les paliers changent avec la date
    this.timer = setInterval(() => void this.syncExpiry().catch((e) => this.logger.error(e)), 3_600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Met à jour les alertes d'échéance. Les appels sont mis à la file pour éviter les doublons. */
  syncExpiry(): Promise<void> {
    const run = this.queue.then(() => this.applyExpiry());
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async applyExpiry() {
    const wanted = [...(await wantedExpiryAlerts(this.prisma, await this.settings.documentThresholds())), ...(await wantedLimitationAlerts(this.prisma))];
    const wantedKeys = new Set(wanted.map((a) => a.dedupeKey));
    const existing = await this.prisma.alert.findMany({
      where: { type: { in: ['DRIVER_DOCUMENT', 'VEHICLE_DOCUMENT', 'LEASE_END', 'EQUIPMENT_CONTROL', 'INVOICE_LIMITATION'] } },
      select: { id: true, dedupeKey: true, status: true, handledById: true },
    });
    const byKey = new Map(existing.map((a) => [a.dedupeKey, a]));

    // 1. Fermer les alertes devenues sans objet (renouvellement, palier suivant...)
    for (const alert of existing) {
      if (alert.status !== 'CLOSED' && !wantedKeys.has(alert.dedupeKey ?? '')) {
        await this.setSystemStatus(alert.id, 'CLOSED', 'Fermée automatiquement : échéance mise à jour');
      }
    }

    // 2. Ouvrir les nouvelles. Une alerte close par une personne ne revient pas.
    for (const data of wanted) {
      const alert = byKey.get(data.dedupeKey);
      if (!alert) {
        await this.prisma.$transaction(async (tx) => {
          const created = await tx.alert.create({ data });
          await this.audit.log({ actor: SYSTEM, action: 'CREATE', entity: 'Alert', entityId: created.id, after: created }, tx);
        });
      } else if (alert.status === 'CLOSED' && !alert.handledById) {
        await this.setSystemStatus(alert.id, 'OPEN', null);
      }
    }
  }

  private async setSystemStatus(id: string, status: RequestStatus, resolutionNote: string | null) {
    await this.prisma.$transaction(async (tx) => {
      const closedAt = status === 'CLOSED' ? new Date() : null;
      const after = await tx.alert.update({ where: { id }, data: { status, closedAt, resolutionNote } });
      // Rouverte : elle redevient non lue et visible pour tout le monde
      if (status === 'OPEN') await tx.alertUserState.deleteMany({ where: { alertId: id } });
      await this.audit.log({ actor: SYSTEM, action: 'UPDATE', entity: 'Alert', entityId: id, after }, tx);
    });
  }

  /** Le parc a corrigé le compteur : ses alertes de relevé inhabituel n'ont plus d'objet. */
  async closeMileage(tx: Prisma.TransactionClient, truckId: string, resolutionNote: string, actor: AuthUser) {
    const open = await tx.alert.findMany({ where: { type: 'MILEAGE', truckId, status: { not: 'CLOSED' } } });
    for (const before of open) {
      const data = { status: 'CLOSED', closedAt: new Date(), handledById: actor.id, resolutionNote } as const;
      const after = await tx.alert.update({ where: { id: before.id }, data });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Alert', entityId: before.id, before, after }, tx);
    }
  }

  async list(query: ListAlertsDto, user: AuthUser) {
    const allowed = VISIBLE[user.role].filter((t) => !query.urgent || URGENT.includes(t));
    // Centre de notifications : « non lues » exclut aussi les masquées ; « centre » exclut seulement les masquées
    const mine = { userId: user.id };
    const states: Prisma.AlertWhereInput[] = [];
    if (query.unread) states.push({ userStates: { none: { ...mine, OR: [{ readAt: { not: null } }, { hiddenAt: { not: null } }] } } });
    else if (query.center) states.push({ userStates: { none: { ...mine, hiddenAt: { not: null } } } });
    const where: Prisma.AlertWhereInput = {
      type: { in: query.type ? allowed.filter((t) => t === query.type) : allowed },
      status: query.status ?? { not: 'CLOSED' },
      driverId: query.driverId,
      AND: states,
      OR:
        query.truckId || query.trailerId
          ? [
              { vehicleDocument: { truckId: query.truckId, trailerId: query.trailerId } },
              ...(query.truckId ? [{ truckId: query.truckId }] : []),
              { costSheet: { truckId: query.truckId, trailerId: query.trailerId } },
            ]
          : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.alert.findMany({
        where,
        include: { ...OFFICE_INCLUDE, userStates: { where: mine, select: { readAt: true, hiddenAt: true } } },
        // Le type SOS est le premier de l'énumération : il reste en tête, sur la première page
        orderBy: query.status === 'CLOSED' ? { closedAt: 'desc' } : [{ type: 'asc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.alert.count({ where }),
    ]);
    return { items: items.map(({ userStates, ...alert }) => present({ ...alert, readAt: userStates[0]?.readAt ?? null, hidden: !!userStates[0]?.hiddenAt })), total, page: query.page, pageSize: query.pageSize };
  }

  /** Le conducteur ne voit ni les notes du bureau, ni qui s'en occupe. */
  async listForDriver(driverId: string) {
    const items = await this.prisma.alert.findMany({
      where: { driverId, status: { not: 'CLOSED' } },
      include: INCLUDE,
      omit: { handledById: true, resolutionNote: true, dedupeKey: true },
      orderBy: { createdAt: 'desc' },
    });
    return items.map(present);
  }

  async get(id: string, user: AuthUser) {
    const alert = await this.prisma.alert.findUnique({ where: { id }, include: OFFICE_INCLUDE });
    if (!alert) throw new NotFoundException('Alerte introuvable');
    if (!VISIBLE[user.role].includes(alert.type)) throw new ForbiddenException('Accès refusé pour votre rôle');
    return present(alert);
  }

  /** Alerte que ce rôle peut voir, sinon 404 / 403. */
  private async visibleOrThrow(id: string, user: AuthUser) {
    const alert = await this.prisma.alert.findUnique({ where: { id }, select: { id: true, type: true, status: true } });
    if (!alert) throw new NotFoundException('Alerte introuvable');
    if (!VISIBLE[user.role].includes(alert.type)) throw new ForbiddenException('Accès refusé pour votre rôle');
    return alert;
  }

  /** Un SOS non clos ne disparaît pas : il doit d'abord être traité. */
  private static readonly PROTECTED: Prisma.AlertWhereInput = { type: 'SOS', status: { not: 'CLOSED' } };

  /** Marque l'alerte lue, pour cet utilisateur seulement. Pas d'écriture dans l'audit : simple état d'affichage. */
  async markRead(id: string, user: AuthUser) {
    await this.visibleOrThrow(id, user);
    const now = new Date();
    const key = { userId_alertId: { userId: user.id, alertId: id } };
    const state = await this.prisma.alertUserState.findUnique({ where: key });
    if (!state?.readAt) {
      await this.prisma.alertUserState.upsert({ where: key, create: { userId: user.id, alertId: id, readAt: now }, update: { readAt: now } });
    }
    return { id, readAt: (state?.readAt ?? now).toISOString() };
  }

  /** « Tout marquer comme lu » : ne touche qu'à `readAt`, sur les alertes que ce rôle voit. */
  async markAllRead(user: AuthUser) {
    const alerts = await this.prisma.alert.findMany({
      where: { type: { in: VISIBLE[user.role] }, status: { not: 'CLOSED' }, userStates: { none: { userId: user.id, readAt: { not: null } } } },
      select: { id: true },
    });
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.alertUserState.createMany({ data: alerts.map(({ id }) => ({ userId: user.id, alertId: id, readAt: now })), skipDuplicates: true }),
      this.prisma.alertUserState.updateMany({ where: { userId: user.id, alertId: { in: alerts.map((a) => a.id) }, readAt: null }, data: { readAt: now } }),
    ]);
    return { count: alerts.length };
  }

  /** « Supprimer » : masque l'alerte pour cet utilisateur seulement ; elle reste pour les autres et dans la base. */
  async hide(id: string, user: AuthUser) {
    const alert = await this.visibleOrThrow(id, user);
    if (alert.type === 'SOS' && alert.status !== 'CLOSED') throw new ConflictException('Un SOS non traité ne peut pas être supprimé');
    const key = { userId_alertId: { userId: user.id, alertId: id } };
    const before = await this.prisma.alertUserState.findUnique({ where: key });
    if (before?.hiddenAt) return;
    await this.prisma.$transaction(async (tx) => {
      const after = await tx.alertUserState.upsert({ where: key, create: { userId: user.id, alertId: id, hiddenAt: new Date() }, update: { hiddenAt: new Date() } });
      await this.audit.log({ actor: user, action: 'DELETE', entity: 'AlertUserState', entityId: id, before: before ?? { userId: user.id, alertId: id }, after }, tx);
    });
  }

  /** « Supprimer les lues » : seulement celles lues par cet utilisateur, jamais un SOS non traité. */
  async hideRead(user: AuthUser) {
    const states = await this.prisma.alertUserState.findMany({
      where: { userId: user.id, readAt: { not: null }, hiddenAt: null, alert: { type: { in: VISIBLE[user.role] }, NOT: AlertsService.PROTECTED } },
      select: { alertId: true },
    });
    if (!states.length) return { count: 0 };
    const alertIds = states.map((s) => s.alertId);
    await this.prisma.$transaction(async (tx) => {
      await tx.alertUserState.updateMany({ where: { userId: user.id, alertId: { in: alertIds } }, data: { hiddenAt: new Date() } });
      await this.audit.log({ actor: user, action: 'DELETE', entity: 'AlertUserState', after: { userId: user.id, alertIds } }, tx);
    });
    return { count: alertIds.length };
  }

  /** Prise en charge ou clôture par une personne. */
  async handle(id: string, status: 'IN_PROGRESS' | 'CLOSED', user: AuthUser, note?: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'Alert', [id]); // deux personnes sur le même SOS : une alerte close ne se rouvre pas
      const before = await tx.alert.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Alerte introuvable');
      if (!MANAGEABLE[user.role].includes(before.type)) throw new ForbiddenException('Accès refusé pour votre rôle');
      if (before.status === 'CLOSED') throw new BadRequestException('Cette alerte est déjà close');
      if (before.breakdownId || before.maintenanceRequestId) throw new ConflictException('Traitez-la dans « Maintenance » : l’alerte suivra');
      const after = await tx.alert.update({
        where: { id },
        data: { status, handledById: user.id, resolutionNote: note, closedAt: status === 'CLOSED' ? new Date() : null },
      });
      await this.audit.log({ actor: user, action: 'UPDATE', entity: 'Alert', entityId: id, before, after }, tx);
    });
    return this.get(id, user);
  }
}

/** Ajoute le nombre de jours restants, recalculé à chaque lecture. */
function present<T extends Pick<Prisma.AlertGetPayload<{ include: typeof INCLUDE }>, 'driverDocument' | 'vehicleDocument' | 'costSheet' | 'equipment' | 'deadline'>>(alert: T) {
  const expiresAt = (alert.driverDocument ?? alert.vehicleDocument)?.expiresAt ?? (alert.costSheet ? leaseEnd(alert.costSheet) : null) ?? alert.equipment?.nextControlAt ?? alert.deadline ?? null;
  return { ...alert, daysLeft: expiresAt ? daysBetween(today(), expiresAt) : null };
}
