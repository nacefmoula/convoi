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
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { ListAlertsDto } from './alerts.dto';
import { wantedExpiryAlerts } from './expiry-alerts';

const ALL = Object.values(AlertType);
const PARC_TYPES: AlertType[] = ['VEHICLE_DOCUMENT', 'BREAKDOWN', 'MAINTENANCE_REQUEST', 'MILEAGE'];

/** Types d'alertes consultables par rôle. */
const VISIBLE: Record<Role, AlertType[]> = {
  SUPER_ADMIN: ALL,
  // Une panne peut arrêter une mission : l'exploitation la voit, le parc la traite
  EXPLOITATION: ['SOS', 'GPS_LOST', 'BREAKDOWN', 'DRIVER_DOCUMENT', 'VEHICLE_DOCUMENT'],
  RH: ['DRIVER_DOCUMENT'],
  PARC: PARC_TYPES,
  COMPTA: [],
  CONDUCTEUR: [],
};

/** Types d'alertes que le rôle peut prendre en charge et clôturer. */
const MANAGEABLE: Record<Role, AlertType[]> = {
  SUPER_ADMIN: ALL,
  EXPLOITATION: ['SOS', 'GPS_LOST'],
  RH: ['DRIVER_DOCUMENT'],
  PARC: PARC_TYPES,
  COMPTA: [],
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
    const wanted = await wantedExpiryAlerts(this.prisma, await this.settings.alertThresholds());
    const wantedKeys = new Set(wanted.map((a) => a.dedupeKey));
    const existing = await this.prisma.alert.findMany({
      where: { type: { in: ['DRIVER_DOCUMENT', 'VEHICLE_DOCUMENT'] } },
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
    const where: Prisma.AlertWhereInput = {
      type: { in: query.type ? allowed.filter((t) => t === query.type) : allowed },
      status: query.status ?? { not: 'CLOSED' },
      driverId: query.driverId,
      OR:
        query.truckId || query.trailerId
          ? [
              { vehicleDocument: { truckId: query.truckId, trailerId: query.trailerId } },
              ...(query.truckId ? [{ truckId: query.truckId }] : []),
            ]
          : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.alert.findMany({
        where,
        include: OFFICE_INCLUDE,
        // Le type SOS est le premier de l'énumération : il reste en tête, sur la première page
        orderBy: query.status === 'CLOSED' ? { closedAt: 'desc' } : [{ type: 'asc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.alert.count({ where }),
    ]);
    return { items: items.map(present), total, page: query.page, pageSize: query.pageSize };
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

  /** Prise en charge ou clôture par une personne. */
  async handle(id: string, status: 'IN_PROGRESS' | 'CLOSED', user: AuthUser, note?: string) {
    const before = await this.prisma.alert.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Alerte introuvable');
    if (!MANAGEABLE[user.role].includes(before.type)) throw new ForbiddenException('Accès refusé pour votre rôle');
    if (before.status === 'CLOSED') throw new BadRequestException('Cette alerte est déjà close');
    if (before.breakdownId || before.maintenanceRequestId) {
      throw new ConflictException('Traitez-la dans « Maintenance » : l’alerte suivra');
    }

    await this.prisma.$transaction(async (tx) => {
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
function present<T extends Pick<Prisma.AlertGetPayload<{ include: typeof INCLUDE }>, 'driverDocument' | 'vehicleDocument'>>(alert: T) {
  const expiresAt = (alert.driverDocument ?? alert.vehicleDocument)?.expiresAt;
  return { ...alert, daysLeft: expiresAt ? daysBetween(today(), expiresAt) : null };
}
