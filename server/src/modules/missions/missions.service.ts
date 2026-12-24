import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { KmSource, Mission, MissionStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, formatInstant, parisDay } from '../../common/dates';
import { missionPath } from '../../common/gps-distance';
import { lockRows } from '../../common/lock';
import { requestKey } from '../../common/resend';
import { TripPart, freeDays, shiftsBetween, tripOf } from '../../common/truck-calendar';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateMissionDto, ListMissionsDto, MissionTransportDto, PlannedTransportDto, UpdateMissionDto } from './missions.dto';
import { GROUP_KEYS, groupMismatch, leaveGroup } from './load-groups.service';
import { activeInvoiceLine } from '../waybills/invoiced';
import { missionLoads } from './mission-loads';
import { nextMissionReference } from './reference';

const ENTITY = 'Mission';
const FROZEN: MissionStatus[] = ['DELIVERED', 'CANCELLED'];

export type MissionStep = 'start' | 'enroute' | 'arrived' | 'loaded' | 'deliver';
const LABEL = { enRouteAt: 'en route', arrivedAt: 'arrivé au chargement' };
/** Heure enregistrée par chaque étape intermédiaire, et celle qu'elle exige avant elle. */
const STAMP: Partial<Record<MissionStep, 'enRouteAt' | 'arrivedAt' | 'loadedAt'>> = { enroute: 'enRouteAt', arrived: 'arrivedAt', loaded: 'loadedAt' };
const PREVIOUS: Partial<Record<MissionStep, 'enRouteAt' | 'arrivedAt'>> = { arrived: 'enRouteAt', loaded: 'arrivedAt' };

const INCLUDE = {
  client: { select: { id: true, name: true } },
  driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
} satisfies Prisma.MissionInclude;

/** Ce que voit le conducteur : du client, seulement le nom. */
const FOR_DRIVER = { client: { select: { name: true } } } satisfies Prisma.MissionInclude;

/** Km, jours, péages, camion : données de gestion du bureau, jamais montrées au conducteur. */
const DRIVER_HIDDEN = {
  plannedKm: true, plannedKmSource: true, plannedDays: true, plannedTollsCents: true, costCalculationId: true, returnMode: true, returnLoadedKm: true,
  actualKm: true, actualDays: true, actualDriverDays: true, actualTollsCents: true, actualsFrozenAt: true, gpsPartialKm: true, relayedAt: true, truckId: true, trailerId: true, loadGroupId: true, requestId: true,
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

  async list({ page, pageSize, from, to, q, order = 'desc', ...filters }: ListMissionsDto) {
    const contains = { contains: q, mode: 'insensitive' as const };
    const where: Prisma.MissionWhereInput = {
      ...filters,
      deliveryAt: from ? { gte: new Date(from) } : undefined,
      pickupAt: to ? { lt: new Date(to) } : undefined,
      OR: q ? [{ reference: contains }, { pickupCity: contains }, { deliveryCity: contains }, { client: { name: contains } }] : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.mission.findMany({
        where,
        include: INCLUDE,
        orderBy: { pickupAt: order },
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

  async create({ requestId, ...dto }: CreateMissionDto, actor: AuthUser) {
    const pickupAt = new Date(dto.pickupAt);
    const deliveryAt = new Date(dto.deliveryAt);
    this.checkDates(pickupAt, deliveryAt);
    await this.checkClient(dto.clientId);
    if (dto.driverId) await this.checkDriver(this.prisma, dto.driverId);
    const planned = await this.planned(dto);
    const { plannedKmSource: _source, ...fields } = dto;

    const id = await this.prisma.$transaction(async (tx) => {
      const key = await requestKey(tx, requestId, actor);
      const known = key && (await tx.mission.findUnique({ where: { requestId: key }, select: { id: true } }));
      if (known) return known.id;
      const created = await tx.mission.create({
        data: {
          ...fields,
          ...planned,
          ...kmSource(dto.plannedKm, dto.plannedKmSource),
          pickupAt,
          deliveryAt,
          reference: await nextMissionReference(tx),
          status: dto.driverId ? 'PLANNED' : 'DRAFT',
          requestId: key,
        },
      });
      await this.audit.log({ actor, action: 'CREATE', entity: ENTITY, entityId: created.id, after: created }, tx);
      return created.id;
    });
    return this.get(id);
  }

  async update(id: string, dto: UpdateMissionDto, actor: AuthUser) {
    const pickupAt = dto.pickupAt ? new Date(dto.pickupAt) : undefined;
    const deliveryAt = dto.deliveryAt ? new Date(dto.deliveryAt) : undefined;
    if (dto.clientId) await this.checkClient(dto.clientId);
    const { plannedKmSource: _source, ...fields } = dto;
    const data = { ...fields, ...(await this.planned(dto)), ...kmSource(dto.plannedKm, dto.plannedKmSource), pickupAt, deliveryAt };
    await this.change(id, actor, async (before, tx) => {
      this.checkOpen(before);
      this.checkDates(pickupAt ?? before.pickupAt, deliveryAt ?? before.deliveryAt);
      if (dto.clientId && dto.clientId !== before.clientId) await this.moveWaybills(tx, id, dto.clientId, actor);
      return data;
    });
    return this.get(id);
  }

  /**
   * La mission change de client : ses lettres de voiture suivent et repassent « à affecter », le bureau confirme leur rattachement.
   * Refusé si l'une d'elles est déjà facturée à l'ancien client.
   */
  private async moveWaybills(tx: Prisma.TransactionClient, missionId: string, clientId: string, actor: AuthUser) {
    const where = { missionId, OR: [{ clientId: null }, { clientId: { not: clientId } }] };
    await lockRows(tx, 'Waybill', (await tx.waybill.findMany({ where, select: { id: true } })).map((w) => w.id));
    if (await tx.invoiceLine.count({ where: { waybill: where, ...activeInvoiceLine(tx) } })) {
      throw new ConflictException('Une lettre de voiture de cette mission est déjà facturée à son client actuel : le client de la mission ne se change plus');
    }
    for (const before of await tx.waybill.findMany({ where })) {
      const status = before.status === 'DISCARDED' ? 'DISCARDED' : 'TO_ASSIGN';
      const after = await tx.waybill.update({ where: { id: before.id }, data: { clientId, contractId: null, status, assignedAt: null, assignedById: null } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Waybill', entityId: before.id, before, after }, tx);
    }
  }

  /**
   * Correction du transport au bureau (prévu, réel, camion, remorque), même après la livraison : c'est là qu'on corrige
   * un km GPS douteux. `null` efface une valeur : le calcul retombe alors sur le prévu.
   */
  async setTransport(id: string, dto: MissionTransportDto, actor: AuthUser) {
    for (const [key, vehicle] of [['truckId', 'truck'], ['trailerId', 'trailer']] as const) {
      const value = dto[key];
      if (value && !(await (this.prisma[vehicle] as typeof this.prisma.truck).count({ where: { id: value } }))) {
        throw new NotFoundException(vehicle === 'truck' ? 'Camion introuvable' : 'Remorque introuvable');
      }
    }
    // Le mode de retour est toujours renseigné (à vide par défaut) : un `null` envoyé est ignoré
    const { returnMode, plannedKmSource, ...rest } = dto;
    // Des km réels saisis au bureau remplacent le relevé GPS incomplet : il n'y a plus rien à vérifier
    const checked = typeof dto.actualKm === 'number' ? { gpsPartialKm: null } : {};
    await this.change(id, actor, (before) => {
      if (before.status === 'CANCELLED') throw new ConflictException('Mission annulée : non modifiable');
      return { ...rest, ...checked, ...kmSource(dto.plannedKm, plannedKmSource), ...(returnMode ? { returnMode } : {}) };
    });
    return this.get(id);
  }

  /**
   * Confie la mission à un conducteur, ou la remet « à affecter ». Déjà commencée, elle peut seulement être reprise par un autre conducteur,
   * une fois le service du premier terminé (départ, maladie, relais) : elle reste en cours, avec ses étapes déjà faites.
   * Chargement groupé : un seul camion, donc le conducteur change pour toutes ses missions à la fois.
   */
  async assign(id: string, driverId: string | null, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const mission = await this.lock(tx, id);
      this.checkOpen(mission);
      if (driverId === mission.driverId) return;
      if (driverId) await this.checkDriver(tx, driverId);
      const members = mission.loadGroupId ? await tx.mission.findMany({ where: { loadGroupId: mission.loadGroupId, status: { not: 'CANCELLED' } } }) : [mission];
      const delivered = members.find((m) => m.status === 'DELIVERED');
      if (delivered) throw new ConflictException(`La mission ${delivered.reference} du même chargement est déjà livrée : dégroupez d’abord`);
      if (members.some((m) => m.status === 'IN_PROGRESS')) await this.checkRelay(tx, mission.driverId, driverId);
      for (const before of members) {
        const data = before.status === 'IN_PROGRESS' ? { driverId, relayedAt: new Date() } : { driverId, status: driverId ? ('PLANNED' as const) : ('DRAFT' as const) };
        const after = await tx.mission.update({ where: { id: before.id }, data });
        await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: before.id, before, after }, tx);
      }
    });
    return this.get(id);
  }

  /** Mission commencée : jamais sans conducteur, et jamais retirée à quelqu'un qui est en train de la faire. */
  private async checkRelay(tx: Prisma.TransactionClient, from: string | null, to: string | null) {
    if (!to) throw new ConflictException('La mission est déjà commencée : confiez-la à un autre conducteur, ou annulez-la');
    if (from && (await tx.dutySession.count({ where: { driverId: from, status: { not: 'ENDED' } } }))) {
      throw new ConflictException('La mission est déjà commencée et son conducteur est en service : terminez d’abord son service depuis la carte');
    }
  }

  /** Le bureau déclare livrée une mission en cours : sans cela, elle resterait ouverte et hors du résultat si le conducteur ne peut plus le dire. */
  async deliveredByOffice(id: string, at: Date, actor: AuthUser) {
    await this.change(id, actor, async (before, tx) => {
      if (before.status !== 'IN_PROGRESS' || !before.driverId || !before.startedAt) throw new ConflictException("Cette mission n'est pas en cours");
      const since = before.loadedAt ?? before.arrivedAt ?? before.enRouteAt ?? before.startedAt;
      if (at > new Date()) throw new BadRequestException('La livraison ne peut pas être dans le futur');
      if (at < since) throw new BadRequestException(`La dernière étape du conducteur est plus récente (${formatInstant(since)})`);
      return { status: 'DELIVERED', deliveredAt: at, ...(await this.freezeActuals(tx, before, before.driverId, at, { byOffice: true })) };
    });
    return this.get(id);
  }

  /** Seule une mission jamais commencée se supprime ; sinon on l'annule. */
  async remove(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      if (before.startedAt || (await tx.waybill.count({ where: { missionId: id } }))) {
        throw new ConflictException('Mission commencée : annulez-la au lieu de la supprimer');
      }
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
    // Le conducteur n'est jamais bloqué : s'il livre avec un autre camion que le reste du groupe, le bureau est averti (missionLoads)
    await this.change(id, user, async (before, tx) => {
      if (before.driverId !== driverId) throw new NotFoundException('Mission introuvable');
      if (before.status !== (step === 'start' ? 'PLANNED' : 'IN_PROGRESS')) {
        throw new ConflictException(step === 'start' ? 'Cette mission ne peut pas être démarrée' : "Cette mission n'est pas en cours");
      }
      // Chaque étape intermédiaire exige la précédente, et ne se refait pas
      const field = STAMP[step];
      if (field && before[field]) throw new ConflictException('Étape déjà enregistrée');
      const need = PREVIOUS[step];
      if (need && !before[need]) throw new ConflictException(`Étape précédente manquante : ${LABEL[need]}`);
      if (!(await tx.dutySession.count({ where: { driverId, status: 'ACTIVE' } }))) {
        throw new ConflictException('Démarrez (ou reprenez) votre service avant');
      }
      const now = new Date();
      if (field) return { [field]: now };
      if (step === 'start') return { status: 'IN_PROGRESS', startedAt: now };
      return { status: 'DELIVERED', deliveredAt: now, ...(await this.freezeActuals(tx, before, driverId, now)) };
    }, { driver: true });
    return this.getMine(id, driverId);
  }

  // ---------- règles ----------

  /**
   * Fige à la livraison ce qui a vraiment été fait : km d'après le GPS du conducteur pendant la mission, jours (`daysAtDelivery`),
   * camion et remorque du service. Rien de ce qui manque n'est inventé : sans position GPS, ou si le GPS a été coupé en route
   * (`gpsPartialKm`, « km à vérifier »), `actualKm` reste vide et le calcul garde le prévu. Le bureau peut corriger ensuite.
   * Mission reprise en cours de route : seuls les km du deuxième conducteur sont relevés, il manque ceux du premier : toujours à vérifier.
   * Livraison déclarée par le bureau : sans aucun km relevé, à vérifier aussi (les positions restées dans le téléphone arriveront trop tard).
   */
  private async freezeActuals(tx: Prisma.TransactionClient, mission: Mission, driverId: string, now: Date, { byOffice = false } = {}): Promise<Prisma.MissionUncheckedUpdateInput> {
    const from = mission.startedAt ?? now;
    const seenFrom = mission.relayedAt ?? from;
    const positions = await tx.gpsPosition.findMany({
      where: { driverId, recordedAt: { gte: seenFrom, lte: now } },
      select: { latitude: true, longitude: true, recordedAt: true },
    });
    const pauses = await tx.dutyPause.findMany({
      where: { dutySession: { driverId }, startedAt: { lte: now }, OR: [{ endedAt: null }, { endedAt: { gte: seenFrom } }] },
      select: { startedAt: true, endedAt: true },
    });
    const duty = await tx.dutySession.findFirst({
      where: { driverId, startedAt: { lte: now }, OR: [{ endedAt: null }, { endedAt: { gte: from } }] },
      orderBy: { startedAt: 'desc' },
      select: { assignment: { select: { truckId: true, trailerId: true } } },
    });
    const path = missionPath(positions, seenFrom, now, mission.plannedKm, pauses);
    const km = path.km;
    const partial = path.partial || mission.relayedAt !== null || (byOffice && km === 0);
    const truckId = duty?.assignment.truckId ?? null;
    return {
      actualKm: km > 0 && !partial ? km : null,
      gpsPartialKm: partial ? km : null,
      ...(await this.daysAtDelivery(tx, mission, driverId, truckId, from, now)),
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
  private async daysAtDelivery(tx: Prisma.TransactionClient, mission: Mission, driverId: string, truckId: string | null, from: Date, now: Date): Promise<Pick<Mission, 'actualDays' | 'actualDriverDays'>> {
    const planned = mission.plannedDays;
    if (planned === 0) return { actualDays: null, actualDriverDays: null };
    const day = (instant: Date) => new Date(`${parisDay(instant)}T00:00:00Z`);
    const [first, last] = [day(from), day(now)];
    const others = await tx.mission.findMany({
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

  /**
   * Modifie une mission : `edit` vérifie son état et rend les valeurs à écrire, une fois la mission verrouillée et relue. Deux gestes au même
   * instant (le conducteur livre, le bureau annule) passent donc l'un après l'autre, et le second voit ce que le premier a fait.
   */
  private async change(
    id: string,
    actor: AuthUser,
    edit: (before: Mission, tx: Prisma.TransactionClient) => Prisma.MissionUncheckedUpdateInput | Promise<Prisma.MissionUncheckedUpdateInput>,
    { driver = false } = {},
  ) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id, { group: !driver });
      const data = await edit(before, tx);
      // Une mission annulée quitte son chargement : elle ne doit plus porter une part du coût
      const leaving = data.status === 'CANCELLED' && before.loadGroupId !== null;
      const after = await tx.mission.update({ where: { id }, data: leaving ? { ...data, loadGroupId: null } : data });
      if (after.loadGroupId && !driver) await this.keepTogether(tx, before, after);
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
      if (leaving) await leaveGroup(tx, this.audit, before, actor);
    });
  }

  /**
   * Verrouille la mission jusqu'à la fin de la transaction, puis la relit. Chargement groupé : lui d'abord, puis toutes ses missions
   * (même ordre partout, sinon deux demandes pourraient s'attendre l'une l'autre).
   */
  private async lock(tx: Prisma.TransactionClient, id: string, { group = true } = {}): Promise<Mission> {
    const seen = group ? await tx.mission.findUnique({ where: { id }, select: { loadGroupId: true } }) : null;
    const loadGroupId = seen?.loadGroupId ?? null;
    if (loadGroupId) await lockRows(tx, 'LoadGroup', [loadGroupId]);
    const others = loadGroupId ? await tx.mission.findMany({ where: { loadGroupId }, select: { id: true } }) : [];
    await lockRows(tx, 'Mission', [...new Set([id, ...others.map((m) => m.id)])]);
    const mission = await tx.mission.findUnique({ where: { id } });
    if (!mission) throw new NotFoundException('Mission introuvable');
    if (group && mission.loadGroupId !== loadGroupId) throw new ConflictException('Cette mission vient de changer : réessayez');
    return mission;
  }

  /** Chargement groupé = un seul trajet : une de ses missions ne change pas seule de conducteur, de camion ou de dates. */
  private async keepTogether(tx: Prisma.TransactionClient, before: Mission, after: Mission) {
    if (GROUP_KEYS.every((key) => before[key]?.valueOf() === after[key]?.valueOf())) return;
    const group = await tx.loadGroup.findUniqueOrThrow({ where: { id: after.loadGroupId! }, include: { missions: { where: { status: { not: 'CANCELLED' } } } } });
    const reason = groupMismatch(group.missions);
    if (reason) throw new ConflictException(`${after.reference} fait partie du chargement ${group.reference}. ${reason}. Retirez-la d’abord du chargement`);
  }

  private checkOpen({ status }: Mission) {
    if (FROZEN.includes(status)) throw new ConflictException('Mission livrée ou annulée : non modifiable');
  }

  private checkDates(pickupAt: Date, deliveryAt: Date) {
    if (deliveryAt < pickupAt) throw new BadRequestException('La livraison précède l’enlèvement');
  }

  private async checkClient(id: string) {
    if (!(await this.prisma.client.count({ where: { id, isActive: true } }))) {
      throw new NotFoundException('Client introuvable');
    }
  }

  /** Dans une transaction, la fiche est verrouillée : elle ne peut pas être suspendue au même instant. */
  private async checkDriver(db: Prisma.TransactionClient, id: string) {
    if (db !== this.prisma) await lockRows(db, 'Driver', [id]);
    const driver = await db.driver.findUnique({ where: { id }, select: { status: true } });
    if (!driver) throw new NotFoundException('Conducteur introuvable');
    if (driver.status !== 'ACTIVE') throw new ConflictException('Ce conducteur est suspendu ou sorti');
  }
}
