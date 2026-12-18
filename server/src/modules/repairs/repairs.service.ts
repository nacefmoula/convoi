import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AlertType, BreakdownCategory, Prisma, VehicleStatus } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { requireNoImmobilizingBreakdown } from '../../common/breakdown-check';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AssignmentsService } from '../assignments/assignments.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { AskMaintenanceDto, CloseBreakdownDto, CreateMaintenanceDto, DeclareBreakdownDto, ListRepairsDto, Target } from './repairs.dto';

export const MAX_BREAKDOWN_PHOTOS = 6;

const LABELS: Record<BreakdownCategory, string> = {
  FREINS: 'Freins',
  PNEU: 'Pneu',
  MOTEUR: 'Moteur',
  ECLAIRAGE: 'Éclairage',
  ATTELAGE: 'Attelage',
  CARROSSERIE: 'Carrosserie',
  AUTRE: 'Autre panne',
};

const VEHICLES = {
  truck: { select: { id: true, code: true, plate: true, status: true } },
  trailer: { select: { id: true, code: true, plate: true, status: true } },
} as const;
const OFFICE = {
  ...VEHICLES,
  driver: { select: { id: true, user: { select: { firstName: true, lastName: true, phone: true } } } },
  handledBy: { select: { firstName: true, lastName: true } },
} as const;
const BREAKDOWN = {
  ...OFFICE,
  photos: { select: { id: true }, orderBy: { createdAt: 'asc' } },
  maintenanceRequests: { select: { id: true, status: true, description: true } },
} satisfies Prisma.BreakdownInclude;
const MAINTENANCE = { ...OFFICE, breakdown: { select: { id: true, category: true } } } satisfies Prisma.MaintenanceRequestInclude;

/** Le conducteur suit sa déclaration, sans savoir qui s'en occupe. */
const HIDDEN = { handledById: true, requestId: true, costHtCents: true } as const;
const CODES = { truck: { select: { code: true } }, trailer: { select: { code: true } } } as const;

type Link = { breakdownId: string } | { maintenanceRequestId: string };

/** Le coût d'une intervention est vu du parc, de la compta (résultat de gestion) et de l'administrateur ; pas de l'exploitation. */
const costVisibility = (user: AuthUser) => (['PARC', 'COMPTA', 'SUPER_ADMIN'].includes(user.role) ? {} : { costHtCents: true as const });

/** Pannes et demandes de maintenance : déclarées par le conducteur, traitées par le parc. L'alerte du parc suit leur état. */
@Injectable()
export class RepairsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignments: AssignmentsService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  // ---------- conducteur ----------

  async mine(driverId: string) {
    const recent = { where: { driverId }, omit: HIDDEN, orderBy: { createdAt: 'desc' as const }, take: 50 };
    const [breakdowns, requests] = await this.prisma.$transaction([
      this.prisma.breakdown.findMany({ ...recent, include: CODES }),
      this.prisma.maintenanceRequest.findMany({ ...recent, include: CODES }),
    ]);
    return { breakdowns, requests };
  }

  async declare({ target, category, description, immobilized = false, requestId }: DeclareBreakdownDto, photos: UploadedFileData[], user: AuthUser) {
    const driverId = user.driverId!;
    const vehicle = await this.assigned(driverId, target);
    await this.once(requestId, driverId, 'breakdown', (key) =>
      this.files.transaction(user, async (tx, files) => {
        const breakdown = await tx.breakdown.create({
          data: { ...vehicle.ref, driverId, category, description: description.trim(), immobilized, requestId: key },
        });
        const saved: string[] = [];
        for (const photo of photos) saved.push(await files.add(photo, { ownerDriverId: driverId, imageOnly: true }));
        await tx.fileAsset.updateMany({ where: { id: { in: saved } }, data: { breakdownId: breakdown.id } });
        const after = { ...breakdown, photos: saved };
        await this.audit.log({ actor: user, action: 'CREATE', entity: 'Breakdown', entityId: breakdown.id, after }, tx);
        if (immobilized) await this.setStatus(tx, vehicle.ref, 'IMMOBILIZED', user);
        const title = `${immobilized ? 'Véhicule immobilisé' : 'Panne'} — ${vehicle.code} : ${LABELS[category]}`;
        await this.warn(tx, 'BREAKDOWN', title, description, vehicle.ref, { breakdownId: breakdown.id }, user);
      }),
    );
    return this.mine(driverId);
  }

  async ask({ target, description, requestId }: AskMaintenanceDto, user: AuthUser) {
    const driverId = user.driverId!;
    const vehicle = await this.assigned(driverId, target);
    await this.once(requestId, driverId, 'maintenanceRequest', (key) =>
      this.prisma.$transaction(async (tx) => {
        const after = await tx.maintenanceRequest.create({ data: { ...vehicle.ref, driverId, description: description.trim(), requestId: key } });
        await this.audit.log({ actor: user, action: 'CREATE', entity: 'MaintenanceRequest', entityId: after.id, after }, tx);
        await this.warn(tx, 'MAINTENANCE_REQUEST', `Demande de maintenance — ${vehicle.code}`, description, vehicle.ref, { maintenanceRequestId: after.id }, user);
      }),
    );
    return this.mine(driverId);
  }

  // ---------- parc ----------

  async breakdowns({ page, pageSize, ...where }: ListRepairsDto, user: AuthUser) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.breakdown.findMany({
        where,
        include: BREAKDOWN,
        omit: costVisibility(user),
        // Les véhicules arrêtés d'abord, tant qu'on regarde ce qui reste à traiter
        orderBy: where.status && where.status !== 'CLOSED' ? [{ immobilized: 'desc' }, { createdAt: 'asc' }] : { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.breakdown.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async breakdown(id: string, user: AuthUser) {
    const found = await this.prisma.breakdown.findUnique({ where: { id }, include: BREAKDOWN, omit: costVisibility(user) });
    if (!found) throw new NotFoundException('Panne introuvable');
    return found;
  }

  async requests({ page, pageSize, ...where }: ListRepairsDto, user: AuthUser) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.maintenanceRequest.findMany({
        where,
        include: MAINTENANCE,
        omit: costVisibility(user),
        orderBy: { createdAt: where.status && where.status !== 'CLOSED' ? 'asc' : 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.maintenanceRequest.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async request(id: string, user: AuthUser) {
    const found = await this.prisma.maintenanceRequest.findUnique({ where: { id }, include: MAINTENANCE, omit: costVisibility(user) });
    if (!found) throw new NotFoundException('Demande introuvable');
    return found;
  }

  /** Demande ouverte par le parc lui-même : pas d'alerte, il la connaît déjà. */
  async create({ truckId, trailerId, breakdownId, description }: CreateMaintenanceDto, actor: AuthUser) {
    if (!truckId === !trailerId) throw new BadRequestException('Choisissez un camion ou une remorque');
    const id = await this.prisma.$transaction(async (tx) => {
      const exists = truckId ? await tx.truck.count({ where: { id: truckId } }) : await tx.trailer.count({ where: { id: trailerId } });
      if (!exists) throw new NotFoundException('Véhicule introuvable');
      if (breakdownId && !(await tx.breakdown.count({ where: { id: breakdownId, truckId: truckId ?? null, trailerId: trailerId ?? null } }))) {
        throw new BadRequestException("Cette panne ne concerne pas ce véhicule");
      }
      const after = await tx.maintenanceRequest.create({ data: { truckId, trailerId, breakdownId, description: description.trim() } });
      await this.audit.log({ actor, action: 'CREATE', entity: 'MaintenanceRequest', entityId: after.id, after }, tx);
      return after.id;
    });
    return this.request(id, actor);
  }

  async takeBreakdown(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'Breakdown', [id]);
      const before = await tx.breakdown.findUnique({ where: { id } });
      this.requireOpen(before);
      const data = { status: 'IN_PROGRESS', handledById: actor.id } as const;
      const after = await tx.breakdown.update({ where: { id }, data });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Breakdown', entityId: id, before, after }, tx);
      await this.followAlert(tx, { breakdownId: id }, data, actor);
    });
    return this.breakdown(id, actor);
  }

  async closeBreakdown(id: string, { resolution, vehicleStatus, costHtCents }: CloseBreakdownDto, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'Breakdown', [id]);
      const before = await tx.breakdown.findUnique({ where: { id }, include: { truck: true, trailer: true } });
      this.requireOpen(before);
      const { truck, trailer, ...breakdown } = before;
      const current = (truck ?? trailer)!.status;
      // Retiré du parc, ou déjà remis en service : il n'y a plus rien à décider
      if (breakdown.immobilized && (current === 'IMMOBILIZED' || current === 'IN_MAINTENANCE')) {
        if (!vehicleStatus) throw new BadRequestException('Indiquez si le véhicule peut repartir');
        if (vehicleStatus === 'AVAILABLE') {
          await this.lockVehicle(tx, breakdown);
          await requireNoImmobilizingBreakdown(tx, { truckId: breakdown.truckId, trailerId: breakdown.trailerId }, id);
        }
        await this.setStatus(tx, breakdown, vehicleStatus, actor);
      } else if (vehicleStatus) {
        throw new BadRequestException("Cette panne n'immobilise pas le véhicule : son statut ne change pas");
      }
      const data = { status: 'CLOSED', closedAt: new Date(), handledById: actor.id, resolution: resolution.trim() } as const;
      if (costHtCents !== undefined) await this.requireNoDoubleCost(tx, { breakdownId: id });
      const after = await tx.breakdown.update({ where: { id }, data: { ...data, costHtCents } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Breakdown', entityId: id, before: breakdown, after }, tx);
      await this.followAlert(tx, { breakdownId: id }, data, actor);
    });
    return this.breakdown(id, actor);
  }

  /** Prise en charge (sans `resolution`) ou clôture d'une demande de maintenance. */
  async handleRequest(id: string, resolution: string | undefined, actor: AuthUser, costHtCents?: number) {
    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'MaintenanceRequest', [id]);
      const before = await tx.maintenanceRequest.findUnique({ where: { id } });
      this.requireOpen(before);
      const data = resolution === undefined
        ? ({ status: 'IN_PROGRESS', handledById: actor.id } as const)
        : ({ status: 'CLOSED', closedAt: new Date(), handledById: actor.id, resolution: resolution.trim() } as const);
      if (costHtCents !== undefined) await this.requireNoDoubleCost(tx, { maintenanceRequestId: id });
      const after = await tx.maintenanceRequest.update({ where: { id }, data: resolution === undefined ? data : { ...data, costHtCents } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'MaintenanceRequest', entityId: id, before, after }, tx);
      await this.followAlert(tx, { maintenanceRequestId: id }, data, actor);
    });
    return this.request(id, actor);
  }

  // ---------- règles ----------

  /**
   * Une panne et la demande de maintenance qui en découle sont souvent la même facture : le coût ne se saisit qu'une fois
   * pour les deux, sinon il serait compté deux fois dans le résultat de gestion.
   */
  private async requireNoDoubleCost(tx: Prisma.TransactionClient, link: Link) {
    const linked = 'breakdownId' in link
      ? await tx.maintenanceRequest.count({ where: { breakdownId: link.breakdownId, costHtCents: { not: null } } })
      : await tx.breakdown.count({ where: { maintenanceRequests: { some: { id: link.maintenanceRequestId } }, costHtCents: { not: null } } });
    if (linked) {
      throw new ConflictException(
        'Le coût de cette intervention est déjà saisi sur ' + ('breakdownId' in link ? 'la demande de maintenance liée' : 'la panne liée') + ' : ne le comptez pas deux fois',
      );
    }
  }

  /** Le conducteur ne signale que le camion ou la remorque qui lui sont affectés. */
  private async assigned(driverId: string, target: Target) {
    const assignment = await this.assignments.current(driverId);
    if (!assignment) throw new ConflictException("Aucun camion ne vous est affecté : appelez le bureau");
    if (target === 'truck') return { ref: { truckId: assignment.truckId }, code: assignment.truck.code };
    if (!assignment.trailer) throw new ConflictException('Aucune remorque ne vous est affectée');
    return { ref: { trailerId: assignment.trailer.id }, code: assignment.trailer.code };
  }

  /** Après une coupure de réseau, la même déclaration renvoyée n'en crée pas une seconde. */
  private async once(requestId: string | undefined, driverId: string, model: 'breakdown' | 'maintenanceRequest', create: (key?: string) => Promise<unknown>) {
    const key = requestId && `${driverId}:${requestId}`;
    const where = { requestId: key };
    const known = model === 'breakdown' ? this.prisma.breakdown.count({ where }) : this.prisma.maintenanceRequest.count({ where });
    if (key && (await known)) return;
    try {
      await create(key);
    } catch (error) {
      if (!(key && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }
  }

  private requireOpen<T extends { status: string }>(item: T | null): asserts item is T {
    if (!item) throw new NotFoundException('Déclaration introuvable');
    if (item.status === 'CLOSED') throw new ConflictException('Cette déclaration est déjà clôturée');
  }

  private async lockVehicle(tx: Prisma.TransactionClient, { truckId, trailerId }: { truckId?: string | null; trailerId?: string | null }) {
    await lockRows(tx, truckId ? 'Truck' : 'Trailer', [(truckId ?? trailerId)!]);
  }

  private async setStatus(tx: Prisma.TransactionClient, ref: { truckId?: string | null; trailerId?: string | null }, status: VehicleStatus, actor: AuthUser) {
    await this.lockVehicle(tx, ref);
    const id = (ref.truckId ?? ref.trailerId)!;
    const entity = ref.truckId ? 'Truck' : 'Trailer';
    const before = ref.truckId
      ? await tx.truck.findUniqueOrThrow({ where: { id }, select: { status: true } })
      : await tx.trailer.findUniqueOrThrow({ where: { id }, select: { status: true } });
    if (before.status === status || before.status === 'RETIRED') return;
    if (ref.truckId) await tx.truck.update({ where: { id }, data: { status } });
    else await tx.trailer.update({ where: { id }, data: { status } });
    await this.audit.log({ actor, action: 'UPDATE', entity, entityId: id, before, after: { status } }, tx);
  }

  private async warn(tx: Prisma.TransactionClient, type: AlertType, title: string, description: string, ref: { truckId?: string }, link: Link, user: AuthUser) {
    const driver = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { firstName: true, lastName: true } });
    const after = await tx.alert.create({
      data: { type, title, description: `${driver.firstName} ${driver.lastName} : ${description.trim()}`.slice(0, 500), driverId: user.driverId, truckId: ref.truckId, ...link },
    });
    await this.audit.log({ actor: user, action: 'CREATE', entity: 'Alert', entityId: after.id, after }, tx);
  }

  private async followAlert(tx: Prisma.TransactionClient, where: Link, { resolution, ...data }: { status: 'IN_PROGRESS' | 'CLOSED'; closedAt?: Date; handledById: string; resolution?: string }, actor: AuthUser) {
    const before = await tx.alert.findFirst({ where });
    if (!before) return;
    const after = await tx.alert.update({ where: { id: before.id }, data: { ...data, resolutionNote: resolution } });
    await this.audit.log({ actor, action: 'UPDATE', entity: 'Alert', entityId: before.id, before, after }, tx);
  }
}
