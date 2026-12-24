import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { KmSource, Mission, MissionStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, parisDay } from '../../common/dates';
import { missionPath } from '../../common/gps-distance';
import { lockRows } from '../../common/lock';
import { TripPart, freeDays, shiftsBetween, tripOf } from '../../common/truck-calendar';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateMissionDto, ListMissionsDto, MissionTransportDto, PlannedTransportDto, UpdateMissionDto } from './missions.dto';
import { GROUP_KEYS, groupMismatch, leaveGroup } from './load-groups.service';
import { missionLoads } from './mission-loads';
import { nextMissionReference } from './reference';

const ENTITY = 'Mission';
const FROZEN: MissionStatus[] = ['DELIVERED', 'CANCELLED'];

export type MissionStep = 'start' | 'enroute' | 'arrived' | 'loaded' | 'deliver';
const LABEL = { enRouteAt: 'en route', arrivedAt: 'arrivé au chargement' };

const INCLUDE = {
  client: { select: { id: true, name: true } },
  driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
} satisfies Prisma.MissionInclude;

/** Ce que voit le conducteur : du client, seulement le nom. */
const FOR_DRIVER = { client: { select: { name: true } } } satisfies Prisma.MissionInclude;

/** Km, jours, péages, camion : données de gestion du bureau, jamais montrées au conducteur. */
const DRIVER_HIDDEN = {
  plannedKm: true, plannedKmSource: true, plannedDays: true, plannedTollsCents: true, costCalculationId: true, returnMode: true, returnLoadedKm: true,
  actualKm: true, actualDays: true, actualDriverDays: true, actualTollsCents: true, actualsFrozenAt: true, gpsPartialKm: true, truckId: true, trailerId: true, loadGroupId: true,
} as const;

/**
 * Origine des km prévus : à chaque fois que des km sont envoyés, on retient s'ils viennent d'un itinéraire ou d'une saisie
 * (sans précision : saisie). Des km effacés n'ont plus d'origine. Rien n'est touché si les km ne sont pas dans la demande.
 */
const kmSource = (km: number | null | undefined, source: KmSource | null | undefined) =>
  km === undefined ? {} : { plannedKmSource: km === null ? null : (source ?? 'MANUAL') };

@Injectable()
export class MissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list({ page, pageSize, ...where }: ListMissionsDto) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.mission.findMany({
        where,
        include: INCLUDE,
        orderBy: { pickupAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.mission.count({ where }),
    ]);
    const loads = await missionLoads(this.prisma, items);
    return { items: items.map((m) => ({ ...m, load: loads.get(m.id) ?? null })), total, page, pageSize };
  }

  async get(id: string) {
    const mission = await this.find(id);
    return { ...mission, load: (await missionLoads(this.prisma, [mission])).get(id) ?? null };
  }

  private async find(id: string) {
    const mission = await this.prisma.mission.findUnique({ where: { id }, include: INCLUDE });
    if (!mission) throw new NotFoundException('Mission introuvable');
    return mission;
  }

  async create(dto: CreateMissionDto, actor: AuthUser) {
    const pickupAt = new Date(dto.pickupAt);
    const deliveryAt = new Date(dto.deliveryAt);
    this.checkDates(pickupAt, deliveryAt);
    await this.checkClient(dto.clientId);
    if (dto.driverId) await this.checkDriver(dto.driverId);
    const planned = await this.planned(dto);
    const { plannedKmSource: _source, ...fields } = dto;

    const id = await this.prisma.$transaction(async (tx) => {
      const created = await tx.mission.create({
        data: {
          ...fields,
          ...planned,
          ...kmSource(dto.plannedKm, dto.plannedKmSource),
          pickupAt,
          deliveryAt,
          reference: await nextMissionReference(tx),
          status: dto.driverId ? 'PLANNED' : 'DRAFT',
        },
      });
      await this.audit.log({ actor, action: 'CREATE', entity: ENTITY, entityId: created.id, after: created }, tx);
      return created.id;
    });
    return this.get(id);
  }

  async update(id: string, dto: UpdateMissionDto, actor: AuthUser) {
    const before = await this.editable(id);
    const pickupAt = dto.pickupAt ? new Date(dto.pickupAt) : undefined;
    const deliveryAt = dto.deliveryAt ? new Date(dto.deliveryAt) : undefined;
    this.checkDates(pickupAt ?? before.pickupAt, deliveryAt ?? before.deliveryAt);
    if (dto.clientId) await this.checkClient(dto.clientId);
    const { plannedKmSource: _source, ...fields } = dto;
    return this.change(before, { ...fields, ...(await this.planned(dto)), ...kmSource(dto.plannedKm, dto.plannedKmSource), pickupAt, deliveryAt }, actor);
  }

  /**
   * Correction du transport au bureau (prévu, réel, camion, remorque), même après la livraison : c'est là qu'on corrige
   * un km GPS douteux. `null` efface une valeur : le calcul retombe alors sur le prévu.
   */
  async setTransport(id: string, dto: MissionTransportDto, actor: AuthUser) {
    const before = await this.find(id);
    if (before.status === 'CANCELLED') throw new ConflictException('Mission annulée : non modifiable');
    for (const [key, vehicle] of [['truckId', 'truck'], ['trailerId', 'trailer']] as const) {
      const value = dto[key];
      if (value && !(await (this.prisma[vehicle] as typeof this.prisma.truck).count({ where: { id: value } }))) {
        throw new NotFoundException(vehicle === 'truck' ? 'Camion introuvable' : 'Remorque introuvable');
      }
    }
    const { client: _client, driver: _driver, ...mission } = before;
    // Le mode de retour est toujours renseigné (à vide par défaut) : un `null` envoyé est ignoré
    const { returnMode, plannedKmSource, ...rest } = dto;
    // Des km réels saisis au bureau remplacent le relevé GPS incomplet : il n'y a plus rien à vérifier
    const checked = typeof dto.actualKm === 'number' ? { gpsPartialKm: null } : {};
    return this.change(mission, { ...rest, ...checked, ...kmSource(dto.plannedKm, plannedKmSource), ...(returnMode ? { returnMode } : {}) }, actor);
  }

  async assign(id: string, driverId: string | null, actor: AuthUser) {
    const before = await this.editable(id);
    if (before.status === 'IN_PROGRESS') throw new ConflictException('La mission est déjà commencée');
    if (driverId) await this.checkDriver(driverId);
    const data = { driverId, status: driverId ? 'PLANNED' : 'DRAFT' } as const;
    if (!before.loadGroupId) return this.change(before, data, actor);
    // Chargement groupé : un seul camion, donc le conducteur change pour toutes ses missions à la fois
    await this.prisma.$transaction(async (tx) => {
      const members = await tx.mission.findMany({ where: { loadGroupId: before.loadGroupId, status: { not: 'CANCELLED' } } });
      const begun = members.find((m) => m.status === 'IN_PROGRESS' || m.status === 'DELIVERED');
      if (begun) throw new ConflictException(`La mission ${begun.reference} du même chargement est déjà commencée : dégroupez d’abord`);
      for (const member of members) {
        const after = await tx.mission.update({ where: { id: member.id }, data });
        await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: member.id, before: member, after }, tx);
      }
    });
    return this.get(id);
  }

  /** Seule une mission jamais commencée se supprime ; sinon on l'annule. */
  async remove(id: string, actor: AuthUser) {
    const before = await this.find(id);
    if (before.startedAt || (await this.prisma.waybill.count({ where: { missionId: id } }))) {
      throw new ConflictException('Mission commencée : annulez-la au lieu de la supprimer');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.mission.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: ENTITY, entityId: id, before }, tx);
      await leaveGroup(tx, this.audit, before, actor);
    });
  }

  // ---------- conducteur ----------

  /** Missions à faire et en cours, plus les livraisons des 7 derniers jours. */
  mine(driverId: string) {
    return this.prisma.mission.findMany({
      where: {
        driverId,
        OR: [
          { status: { in: ['PLANNED', 'IN_PROGRESS'] } },
          { status: 'DELIVERED', deliveredAt: { gte: addDays(new Date(), -7) } },
        ],
      },
      include: FOR_DRIVER,
      omit: DRIVER_HIDDEN,
      orderBy: { pickupAt: 'asc' },
    });
  }

  async getMine(id: string, driverId: string) {
    const mission = await this.prisma.mission.findFirst({ where: { id, driverId }, include: FOR_DRIVER, omit: DRIVER_HIDDEN });
    if (!mission) throw new NotFoundException('Mission introuvable');
    return mission;
  }

  /**
   * Étapes du conducteur, dans l'ordre : démarrer, en route, arrivé, chargé, livrer.
   * Elles exigent un service en cours (la consultation, non). « Livrer » reste possible à tout moment
   * d'une mission en cours : une mission sans étapes intermédiaires se livre comme avant.
   */
  async progress(id: string, step: MissionStep, user: AuthUser) {
    const driverId = user.driverId!;
    const before = await this.getMine(id, driverId);
    if (before.status !== (step === 'start' ? 'PLANNED' : 'IN_PROGRESS')) {
      throw new ConflictException(step === 'start' ? 'Cette mission ne peut pas être démarrée' : "Cette mission n'est pas en cours");
    }
    // Chaque étape intermédiaire exige la précédente, et ne se refait pas
    const previous: Partial<Record<MissionStep, 'enRouteAt' | 'arrivedAt'>> = { arrived: 'enRouteAt', loaded: 'arrivedAt' };
    const stamp: Partial<Record<MissionStep, 'enRouteAt' | 'arrivedAt' | 'loadedAt'>> = { enroute: 'enRouteAt', arrived: 'arrivedAt', loaded: 'loadedAt' };
    const field = stamp[step];
    if (field && before[field]) throw new ConflictException('Étape déjà enregistrée');
    const need = previous[step];
    if (need && !before[need]) throw new ConflictException(`Étape précédente manquante : ${LABEL[need]}`);
    if (!(await this.prisma.dutySession.count({ where: { driverId, status: 'ACTIVE' } }))) {
      throw new ConflictException('Démarrez (ou reprenez) votre service avant');
    }
    const now = new Date();
    // `before` n'a pas les champs de gestion (masqués au conducteur) : on relit la ligne complète pour le journal
    const mission = await this.prisma.mission.findUniqueOrThrow({ where: { id } });
    const data: Prisma.MissionUncheckedUpdateInput =
      step === 'start' ? { status: 'IN_PROGRESS', startedAt: now }
      : step === 'deliver' ? { status: 'DELIVERED', deliveredAt: now, ...(await this.freezeActuals(mission, driverId, now)) }
      : { [field!]: now };
    // Le conducteur n'est jamais bloqué : s'il livre avec un autre camion que le reste du groupe, le bureau est averti (missionLoads)
    await this.change(mission, data, user, { driver: true });
    return this.getMine(id, driverId);
  }

  // ---------- règles ----------

  /**
   * Fige à la livraison ce qui a vraiment été fait : km d'après le GPS du conducteur pendant la mission, jours (`daysAtDelivery`),
   * camion et remorque du service en cours. Rien de ce qui manque n'est inventé : sans position GPS, ou si le GPS a été coupé en route
   * (`gpsPartialKm`, « km à vérifier »), `actualKm` reste vide et le calcul garde le prévu. Le bureau peut corriger ensuite.
   */
  private async freezeActuals(mission: Mission, driverId: string, now: Date): Promise<Prisma.MissionUncheckedUpdateInput> {
    const from = mission.startedAt ?? now;
    const [positions, pauses, duty] = await Promise.all([
      this.prisma.gpsPosition.findMany({
        where: { driverId, recordedAt: { gte: from, lte: now } },
        select: { latitude: true, longitude: true, recordedAt: true },
      }),
      this.prisma.dutyPause.findMany({
        where: { dutySession: { driverId }, startedAt: { lte: now }, OR: [{ endedAt: null }, { endedAt: { gte: from } }] },
        select: { startedAt: true, endedAt: true },
      }),
      this.prisma.dutySession.findFirst({
        where: { driverId, status: 'ACTIVE' },
        select: { assignment: { select: { truckId: true, trailerId: true } } },
      }),
    ]);
    const { km, partial } = missionPath(positions, from, now, mission.plannedKm, pauses);
    const truckId = duty?.assignment.truckId ?? null;
    return {
      actualKm: km > 0 && !partial ? km : null,
      gpsPartialKm: partial ? km : null,
      ...(await this.daysAtDelivery(mission, driverId, truckId, from, now)),
      actualsFrozenAt: now,
      truckId,
      trailerId: duty?.assignment.trailerId ?? null,
    };
  }

  /**
   * Jours mobilisés connus à la livraison ; null = on garde le prévu.
   * - Le prévu couvre tout le trajet, retour compris : il ne cède que si la mission a duré plus longtemps. Une nuit de travail (15 h au plus)
   *   reste une seule journée, même après minuit. « 0 jour » est un choix du bureau (journée déjà comptée dans une autre mission) et reste 0.
   * - Une journée déjà comptée par une autre mission livrée ne se compte pas deux fois : ni celle du camion, ni celle du conducteur. Les deux
   *   se comptent à part (`actualDriverDays`, seulement si le nombre diffère) : deux conducteurs peuvent se relayer sur un camion, et un
   *   conducteur changer de camion dans la journée.
   * - Les missions d'un même chargement groupé gardent chacune leur durée : leur trajet commun n'est compté qu'une fois, au chiffrage.
   */
  private async daysAtDelivery(mission: Mission, driverId: string, truckId: string | null, from: Date, now: Date): Promise<Pick<Mission, 'actualDays' | 'actualDriverDays'>> {
    const planned = mission.plannedDays;
    if (planned === 0) return { actualDays: null, actualDriverDays: null };
    const day = (instant: Date) => new Date(`${parisDay(instant)}T00:00:00Z`);
    const [first, last] = [day(from), day(now)];
    const others = await this.prisma.mission.findMany({
      where: {
        id: { not: mission.id }, status: 'DELIVERED', startedAt: { lte: now }, deliveredAt: { gte: addDays(first, -60) },
        AND: [
          { OR: [{ driverId }, ...(truckId ? [{ truckId }] : [])] },
          ...(mission.loadGroupId ? [{ OR: [{ loadGroupId: null }, { loadGroupId: { not: mission.loadGroupId } }] }] : []),
        ],
      },
      select: { id: true, driverId: true, truckId: true, loadGroupId: true, startedAt: true, deliveredAt: true, actualDays: true, actualDriverDays: true, plannedDays: true },
    });
    const count = (kept: typeof others, daysOf: (o: (typeof others)[number]) => number | null) => {
      const trips = new Map<string, TripPart[]>(); // un chargement groupé est un seul trajet
      for (const o of kept) {
        const key = o.loadGroupId ?? o.id;
        trips.set(key, [...(trips.get(key) ?? []), { start: o.startedAt!, end: o.deliveredAt!, days: daysOf(o) }]);
      }
      return Math.min(freeDays([...trips].map(([key, parts]) => tripOf(key, parts)), first, last), shiftsBetween(from, now));
    };
    const truckDays = count(others.filter((o) => truckId && o.truckId === truckId), (o) => o.actualDays ?? o.plannedDays);
    const driverDays = count(others.filter((o) => o.driverId === driverId), (o) => o.actualDriverDays ?? o.actualDays ?? o.plannedDays);
    const atLeast = planned ?? 0; // le prévu ne cède que si la mission a duré plus longtemps
    return {
      actualDays: truckDays < atLeast ? null : truckDays,
      actualDriverDays: Math.max(atLeast, driverDays) === Math.max(atLeast, truckDays) ? null : Math.max(atLeast, driverDays),
    };
  }

  /**
   * Transport prévu : ce qui est saisi, sinon ce que donne le calcul de trajet choisi (péages et frais ensemble).
   * Du calcul on reprend les km de l'ALLER (`outbound`), pas le total : le retour est ajouté au chiffrage selon le mode de la mission,
   * qui reprend celui du calcul s'il n'est pas saisi. Jours, péages et frais viennent du trajet COMPLET avant répartition
   * (`fullRoundTrip`) : en retour chargé, c'est la mission qui les répartit, pas question de le faire deux fois.
   */
  private async planned({ plannedKm, plannedDays, plannedTollsCents, costCalculationId, returnMode, returnLoadedKm }: PlannedTransportDto) {
    if (!costCalculationId) return {};
    const found = await this.prisma.costCalculation.findUnique({ where: { id: costCalculationId }, select: { result: true, input: true, returnMode: true } });
    if (!found) throw new NotFoundException('Calcul de trajet introuvable');
    const trip = (found.result as { trip?: { outbound?: { km?: number }; fullRoundTrip?: { days?: number; tollsCents?: number; feesCents?: number } } }).trip;
    const total = trip?.fullRoundTrip;
    const otherKm = (found.input as { otherKm?: number } | null)?.otherKm;
    const fromCalculation = plannedKm === undefined && trip?.outbound?.km !== undefined;
    return {
      costCalculationId,
      // Des km repris d'un calcul gardent son origine (itinéraire ou saisie)
      ...(fromCalculation ? { plannedKmSource: (found.input as { outKmSource?: KmSource } | null)?.outKmSource ?? 'MANUAL' } : {}),
      plannedKm: plannedKm ?? trip?.outbound?.km,
      plannedDays: plannedDays ?? total?.days,
      plannedTollsCents: plannedTollsCents ?? (total ? (total.tollsCents ?? 0) + (total.feesCents ?? 0) : undefined),
      returnMode: returnMode ?? found.returnMode,
      returnLoadedKm: returnLoadedKm ?? (found.returnMode === 'CHARGE' ? otherKm : undefined),
    };
  }

  private async change(before: Mission, data: Prisma.MissionUncheckedUpdateInput, actor: AuthUser, { driver = false } = {}) {
    // Une mission annulée quitte son chargement : elle ne doit plus porter une part du coût
    const leaving = data.status === 'CANCELLED' && before.loadGroupId !== null;
    await this.prisma.$transaction(async (tx) => {
      if (before.loadGroupId) await lockRows(tx, 'LoadGroup', [before.loadGroupId]);
      const after: Mission = await tx.mission.update({ where: { id: before.id }, data: leaving ? { ...data, loadGroupId: null } : data });
      if (after.loadGroupId && !driver) await this.keepTogether(tx, before, after);
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: before.id, before, after }, tx);
      if (leaving) await leaveGroup(tx, this.audit, before, actor);
    });
    return this.get(before.id);
  }

  /** Chargement groupé = un seul trajet : une de ses missions ne change pas seule de conducteur, de camion ou de dates. */
  private async keepTogether(tx: Prisma.TransactionClient, before: Mission, after: Mission) {
    if (GROUP_KEYS.every((key) => before[key]?.valueOf() === after[key]?.valueOf())) return;
    const group = await tx.loadGroup.findUniqueOrThrow({ where: { id: after.loadGroupId! }, include: { missions: { where: { status: { not: 'CANCELLED' } } } } });
    const reason = groupMismatch(group.missions);
    if (reason) throw new ConflictException(`${after.reference} fait partie du chargement ${group.reference}. ${reason}. Retirez-la d’abord du chargement`);
  }

  private async editable(id: string) {
    const mission = await this.prisma.mission.findUnique({ where: { id } });
    if (!mission) throw new NotFoundException('Mission introuvable');
    if (FROZEN.includes(mission.status)) throw new ConflictException('Mission livrée ou annulée : non modifiable');
    return mission;
  }

  private checkDates(pickupAt: Date, deliveryAt: Date) {
    if (deliveryAt < pickupAt) throw new BadRequestException('La livraison précède l’enlèvement');
  }

  private async checkClient(id: string) {
    if (!(await this.prisma.client.count({ where: { id, isActive: true } }))) {
      throw new NotFoundException('Client introuvable');
    }
  }

  private async checkDriver(id: string) {
    const driver = await this.prisma.driver.findUnique({ where: { id }, select: { status: true } });
    if (!driver) throw new NotFoundException('Conducteur introuvable');
    if (driver.status !== 'ACTIVE') throw new ConflictException('Ce conducteur est suspendu ou sorti');
  }
}
