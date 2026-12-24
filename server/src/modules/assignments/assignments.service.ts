import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { Assignment, AssignmentStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, daysBetween, formatDay, parisDay, parisMidnight, today } from '../../common/dates';
import { lockAssignments, overlapToConflict } from '../../common/overlap';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { overdueEquipment } from '../equipment/equipment.helpers';
import { CreateAssignmentDto, ListAssignmentsDto, PeriodDto, UpdateAssignmentDto } from './assignments.dto';

const ENTITY = 'Assignment';
const MAX_DAYS_FOR_DRIVER = 31;
const LIVE: AssignmentStatus[] = ['PLANNED', 'ACTIVE'];
const OPEN_SESSION = { status: { not: 'ENDED' } } satisfies Prisma.DutySessionWhereInput;

export const ASSIGNMENT_INCLUDE = {
  driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
  truck: { select: { id: true, code: true, plate: true, brand: true, model: true, status: true, mileageKm: true } },
  trailer: { select: { id: true, code: true, plate: true, kind: true, status: true } },
} satisfies Prisma.AssignmentInclude;

export type AssignmentFull = Prisma.AssignmentGetPayload<{ include: typeof ASSIGNMENT_INCLUDE }>;

interface Slot {
  driverId: string;
  truckId: string;
  trailerId: string | null;
  startAt: Date;
  endAt: Date;
}

/** Ajoute les jours lisibles (le dernier jour est inclus). */
export const presentAssignment = <T extends Pick<Assignment, 'startAt' | 'endAt'>>(assignment: T) => ({
  ...assignment,
  from: parisDay(assignment.startAt),
  to: parisDay(new Date(assignment.endAt.getTime() - 1)),
});

/** Ce que voit le conducteur : pas le motif d'un forçage, écrit par le bureau pour le bureau. */
export const assignmentForDriver = ({ forceReason: _reason, ...assignment }: AssignmentFull) => presentAssignment(assignment);

@Injectable()
export class AssignmentsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AssignmentsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onApplicationBootstrap() {
    await this.closeExpired();
    this.timer = setInterval(() => void this.closeExpired().catch((e) => this.logger.error(e)), 3_600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Les affectations dont la période est passée sont terminées (sauf service encore ouvert). */
  async closeExpired() {
    const expired = await this.prisma.assignment.findMany({
      where: { status: { in: LIVE }, endAt: { lte: new Date() }, dutySessions: { none: OPEN_SESSION } },
    });
    for (const before of expired) {
      await this.prisma.$transaction(async (tx) => {
        const after = await tx.assignment.update({ where: { id: before.id }, data: { status: 'ENDED' } });
        const actor = { id: null, ip: null };
        await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: before.id, before, after }, tx);
      });
    }
  }

  async list(query: ListAssignmentsDto) {
    const where: Prisma.AssignmentWhereInput = {
      driverId: query.driverId,
      truckId: query.truckId,
      trailerId: query.trailerId,
      status: query.status,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.assignment.findMany({
        where,
        include: ASSIGNMENT_INCLUDE,
        orderBy: { startAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.assignment.count({ where }),
    ]);
    return { items: items.map(presentAssignment), total, page: query.page, pageSize: query.pageSize };
  }

  async get(id: string) {
    return presentAssignment(await this.find(id));
  }

  /**
   * Avertissement non bloquant pour le bureau : matériels au contrôle échu sur le camion ou la remorque d'une affectation en cours
   * ou à venir (affectation posée par le bureau ou choisie par le conducteur). Les affectations terminées n'en portent pas.
   */
  async withEquipmentWarnings<T extends { truckId: string; trailerId: string | null; status: AssignmentStatus }>(assignments: T[]) {
    const live = assignments.filter((a) => LIVE.includes(a.status));
    const byVehicle = await overdueEquipment(
      this.prisma,
      live.map((a) => a.truckId),
      live.flatMap((a) => (a.trailerId ? [a.trailerId] : [])),
    );
    return assignments.map((a) => ({
      ...a,
      equipmentWarnings: LIVE.includes(a.status) ? [...(byVehicle.get(a.truckId) ?? []), ...(a.trailerId ? byVehicle.get(a.trailerId) ?? [] : [])] : [],
    }));
  }

  /** Celle du service ouvert (même au-delà de la période), sinon celle qui couvre maintenant. */
  async current(driverId: string) {
    const driven = await this.prisma.assignment.findFirst({
      where: { driverId, dutySessions: { some: OPEN_SESSION } },
      include: ASSIGNMENT_INCLUDE,
    });
    if (driven) return driven;
    const now = new Date();
    return this.prisma.assignment.findFirst({
      where: { driverId, status: { in: LIVE }, startAt: { lte: now }, endAt: { gt: now } },
      include: ASSIGNMENT_INCLUDE,
      orderBy: { startAt: 'desc' },
    });
  }

  async mine(driverId: string) {
    const [current, upcoming] = await Promise.all([
      this.current(driverId),
      this.prisma.assignment.findMany({
        where: { driverId, status: { in: LIVE }, startAt: { gt: new Date() } },
        include: ASSIGNMENT_INCLUDE,
        orderBy: { startAt: 'asc' },
      }),
    ]);
    return { current: current && assignmentForDriver(current), upcoming: upcoming.map(assignmentForDriver) };
  }

  /** Camion et remorque du dernier service : sert à savoir si l'état des lieux est obligatoire. */
  async lastVehicles(driverId: string) {
    const session = await this.prisma.dutySession.findFirst({
      where: { driverId },
      orderBy: { startedAt: 'desc' },
      select: { assignment: { select: { truckId: true, trailerId: true } } },
    });
    return { truckId: session?.assignment.truckId ?? null, trailerId: session?.assignment.trailerId ?? null };
  }

  /** Camions et remorques qu'un conducteur peut choisir pour la période. */
  async availableVehicles(driverId: string, dto: PeriodDto) {
    const period = this.period(dto, MAX_DAYS_FOR_DRIVER);
    const [busy, last, trucks, trailers] = await Promise.all([
      this.prisma.assignment.findMany({
        where: { driverId: { not: driverId }, OR: busyDuring(period) },
        select: { truckId: true, trailerId: true },
      }),
      this.lastVehicles(driverId),
      this.prisma.truck.findMany({
        where: { status: 'AVAILABLE' },
        select: { id: true, code: true, plate: true, brand: true, model: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.trailer.findMany({
        where: { status: 'AVAILABLE' },
        select: { id: true, code: true, plate: true, kind: true },
        orderBy: { code: 'asc' },
      }),
    ]);
    const taken = new Set(busy.flatMap((a) => [a.truckId, a.trailerId]));
    return {
      trucks: trucks
        .filter((t) => !taken.has(t.id))
        .map((t) => ({ ...t, inspectionRequired: t.id !== last.truckId })),
      trailers: trailers
        .filter((t) => !taken.has(t.id))
        .map((t) => ({ ...t, inspectionRequired: t.id !== last.trailerId })),
    };
  }

  /** Choix du conducteur : jamais de forçage, véhicules disponibles seulement. */
  async createForSelf(dto: Omit<CreateAssignmentDto, 'driverId'>, actor: AuthUser) {
    const slot = {
      driverId: actor.driverId!,
      truckId: dto.truckId,
      trailerId: dto.trailerId ?? null,
      ...this.period(dto, MAX_DAYS_FOR_DRIVER),
    };
    return this.save(slot, actor);
  }

  /** Affectation par l'exploitation ; `reason` permet de forcer. */
  async create(dto: CreateAssignmentDto, actor: AuthUser, reason?: string) {
    const slot = {
      driverId: dto.driverId,
      truckId: dto.truckId,
      trailerId: dto.trailerId ?? null,
      ...this.period(dto),
    };
    return this.save(slot, actor, reason);
  }

  async update(id: string, dto: UpdateAssignmentDto, actor: AuthUser) {
    const before = await this.find(id);
    if (!LIVE.includes(before.status)) throw new ConflictException('Cette affectation est terminée');

    const slot: Slot = {
      driverId: before.driverId,
      truckId: dto.truckId ?? before.truckId,
      trailerId: dto.trailerId === undefined ? before.trailerId : dto.trailerId,
      startAt: dto.from ? parisMidnight(new Date(`${dto.from}T00:00:00Z`)) : before.startAt,
      endAt: dto.to ? parisMidnight(addDays(new Date(`${dto.to}T00:00:00Z`), 1)) : before.endAt,
    };
    if (slot.endAt <= slot.startAt || slot.endAt <= new Date()) throw new BadRequestException('Période invalide');

    const vehiclesChange = slot.truckId !== before.truckId || slot.trailerId !== before.trailerId;

    await this.prisma
      .$transaction(async (tx) => {
        await lockAssignments(tx);
        if (!(await tx.assignment.count({ where: { id, status: { in: LIVE } } }))) {
          throw new ConflictException('Cette affectation est terminée');
        }
        if (vehiclesChange) await this.checkVehicles(tx, slot);
        // L'historique des services doit garder le véhicule réellement conduit
        if (vehiclesChange && (await tx.dutySession.count({ where: { assignmentId: id } }))) {
          throw new ConflictException('Cette affectation a déjà servi : terminez-la et créez-en une nouvelle');
        }
        const conflicts = await this.conflicts(tx, slot, id);
        if (conflicts.length) this.refuse(conflicts);
        const own = await tx.assignment.count({
          where: { id: { not: id }, driverId: slot.driverId, status: { in: LIVE }, ...overlapping(slot) },
        });
        if (own) throw new ConflictException('Ce conducteur a déjà une autre affectation sur cette période');

        const { driverId: _driverId, ...data } = slot;
        const after = await tx.assignment.update({ where: { id }, data });
        await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
      })
      .catch(overlapToConflict);
    return this.get(id);
  }

  async end(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockAssignments(tx);
      const before = await tx.assignment.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Affectation introuvable');
      if (!LIVE.includes(before.status)) throw new ConflictException('Cette affectation est déjà terminée');
      if (await tx.dutySession.count({ where: { assignmentId: id, ...OPEN_SESSION } })) {
        throw new ConflictException("Un service est en cours : il doit être terminé d'abord");
      }
      await this.close(tx, before, new Date(), actor);
    });
    return this.get(id);
  }

  /** Termine ou annule toutes les affectations d'un conducteur suspendu ou sorti ; son service doit déjà être clos. */
  async releaseDriver(tx: Prisma.TransactionClient, driverId: string, actor: AuthUser) {
    await lockAssignments(tx);
    for (const assignment of await tx.assignment.findMany({ where: { driverId, status: { in: LIVE } } })) {
      await this.close(tx, assignment, new Date(), actor);
    }
  }

  // ---------- règles ----------

  private period({ from, to }: PeriodDto, maxDays?: number) {
    const first = new Date(`${from}T00:00:00Z`);
    const last = new Date(`${to}T00:00:00Z`);
    if (first < today()) throw new BadRequestException('La période ne peut pas commencer dans le passé');
    if (last < first) throw new BadRequestException('La date de fin précède la date de début');
    if (maxDays && daysBetween(first, last) >= maxDays) {
      throw new BadRequestException(`La période est limitée à ${maxDays} jours`);
    }
    return { startAt: parisMidnight(first), endAt: parisMidnight(addDays(last, 1)) };
  }

  private async save(slot: Slot, actor: AuthUser, reason?: string) {
    const id = await this.prisma
      .$transaction(async (tx) => {
        await lockAssignments(tx);
        // Vérifiés sous verrou : ni suspendu ni retiré au même instant. Un conducteur ne choisit qu'un véhicule disponible
        await this.checkDriver(tx, slot.driverId);
        await this.checkVehicles(tx, slot, { onlyAvailable: actor.role === 'CONDUCTEUR' });
        const others = await this.conflicts(tx, slot);
        if (others.length && !reason) this.refuse(others, actor);
        for (const other of others) {
          if (await tx.dutySession.count({ where: { driverId: other.driverId, ...OPEN_SESSION } })) {
            throw new ConflictException("L'autre conducteur est en service : impossible de forcer l'affectation");
          }
          await this.close(tx, other, slot.startAt, actor, reason);
        }
        await this.replaceOwn(tx, slot, actor);

        const forced = others.length > 0;
        const created = await tx.assignment.create({
          data: { ...slot, forced, forceReason: forced ? reason : null, byOffice: actor.role !== 'CONDUCTEUR' },
        });
        await this.audit.log({ actor, action: 'CREATE', entity: ENTITY, entityId: created.id, after: created }, tx);
        return created.id;
      })
      .catch(overlapToConflict);
    return this.get(id);
  }

  /** Affectations des autres conducteurs qui occupent le camion ou la remorque. */
  private conflicts(tx: Prisma.TransactionClient, slot: Slot, excludeId?: string) {
    const vehicles = [{ truckId: slot.truckId }, ...(slot.trailerId ? [{ trailerId: slot.trailerId }] : [])];
    return tx.assignment.findMany({
      where: {
        id: excludeId ? { not: excludeId } : undefined,
        driverId: { not: slot.driverId },
        AND: [{ OR: vehicles }, { OR: busyDuring(slot) }],
      },
      include: ASSIGNMENT_INCLUDE,
    });
  }

  private refuse(conflicts: AssignmentFull[], actor?: AuthUser): never {
    const message = 'Camion ou remorque déjà affecté sur cette période';
    // Un conducteur n'a pas à savoir à qui le véhicule est affecté
    if (actor?.role === 'CONDUCTEUR') throw new ConflictException(message);
    throw new ConflictException({ statusCode: 409, message, conflicts: conflicts.map(presentAssignment) });
  }

  /**
   * Le nouveau choix remplace l'affectation en cours du conducteur,
   * sauf si l'exploitation l'a posée : seule l'exploitation peut alors la changer.
   */
  private async replaceOwn(tx: Prisma.TransactionClient, slot: Slot, actor: AuthUser) {
    const own = await tx.assignment.findMany({
      where: { driverId: slot.driverId, status: { in: LIVE }, ...overlapping(slot) },
    });
    const imposed = own.find((a) => a.byOffice);
    if (imposed && actor.role === 'CONDUCTEUR') {
      throw new ConflictException({
        statusCode: 409,
        code: 'ASSIGNMENT_LOCKED',
        message: `Votre affectation a été fixée par le bureau (jusqu'au ${formatDay(new Date(`${parisDay(new Date(imposed.endAt.getTime() - 1))}T00:00:00Z`))}) : contactez l'exploitation pour la changer`,
      });
    }
    for (const previous of own) {
      if (previous.startAt > new Date()) {
        throw new ConflictException(
          `Une affectation est déjà prévue à partir du ${formatDay(previous.startAt)} : ${actor.role === 'CONDUCTEUR' ? 'choisissez une période qui se termine avant' : 'annulez-la ou raccourcissez la période'}`,
        );
      }
      if (await tx.dutySession.count({ where: { driverId: slot.driverId, ...OPEN_SESSION } })) {
        throw new ConflictException("Terminez le service en cours avant de changer d'affectation");
      }
      await this.close(tx, previous, slot.startAt, actor);
    }
  }

  /**
   * Libère les véhicules d'une affectation à partir de `from` : raccourcie si la date est future,
   * terminée si elle avait commencé, annulée sinon.
   */
  private async close(
    tx: Prisma.TransactionClient,
    assignment: Assignment,
    from: Date,
    actor: AuthUser,
    reason?: string,
  ) {
    const now = new Date();
    const data: Prisma.AssignmentUpdateInput =
      assignment.startAt < from && from > now
        ? { endAt: from }
        : assignment.startAt <= now
          ? { status: 'ENDED', endAt: new Date(Math.max(now.getTime(), assignment.startAt.getTime() + 1000)) }
          : { status: 'CANCELLED' };
    const after = await tx.assignment.update({ where: { id: assignment.id }, data });
    await this.audit.log(
      {
        actor,
        action: 'UPDATE',
        entity: ENTITY,
        entityId: assignment.id,
        before: assignment,
        after: reason ? { ...after, motifForcage: reason } : after,
      },
      tx,
    );
  }

  private async checkDriver(tx: Prisma.TransactionClient, id: string) {
    const driver = await tx.driver.findUnique({ where: { id }, select: { status: true } });
    if (!driver) throw new NotFoundException('Conducteur introuvable');
    if (driver.status !== 'ACTIVE') throw new ConflictException('Ce conducteur est suspendu ou sorti');
  }

  private async checkVehicles(tx: Prisma.TransactionClient, slot: Slot, { onlyAvailable = false } = {}) {
    const truck = await tx.truck.findUnique({ where: { id: slot.truckId } });
    const trailer = slot.trailerId ? await tx.trailer.findUnique({ where: { id: slot.trailerId } }) : null;
    if (!truck) throw new NotFoundException('Camion introuvable');
    if (slot.trailerId && !trailer) throw new NotFoundException('Remorque introuvable');
    for (const vehicle of [truck, trailer]) {
      if (vehicle && (vehicle.status === 'RETIRED' || (onlyAvailable && vehicle.status !== 'AVAILABLE'))) {
        throw new ConflictException(`${vehicle.code} n'est pas disponible`);
      }
    }
  }

  async find(id: string) {
    const assignment = await this.prisma.assignment.findUnique({ where: { id }, include: ASSIGNMENT_INCLUDE });
    if (!assignment) throw new NotFoundException('Affectation introuvable');
    return assignment;
  }
}

const overlapping = (slot: { startAt: Date; endAt: Date }) => ({
  startAt: { lt: slot.endAt },
  endAt: { gt: slot.startAt },
});

/** Occupé : affectation sur la période, ou service encore ouvert si la période commence maintenant. */
function busyDuring(slot: { startAt: Date; endAt: Date }): Prisma.AssignmentWhereInput[] {
  return [
    { status: { in: LIVE }, ...overlapping(slot) },
    ...(slot.startAt <= new Date() ? [{ dutySessions: { some: OPEN_SESSION } }] : []),
  ];
}
