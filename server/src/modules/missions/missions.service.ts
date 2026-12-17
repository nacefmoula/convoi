import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Mission, MissionStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateMissionDto, ListMissionsDto, UpdateMissionDto } from './missions.dto';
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
    return { items, total, page, pageSize };
  }

  async get(id: string) {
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

    const id = await this.prisma.$transaction(async (tx) => {
      const created = await tx.mission.create({
        data: {
          ...dto,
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
    return this.change(before, { ...dto, pickupAt, deliveryAt }, actor);
  }

  async assign(id: string, driverId: string | null, actor: AuthUser) {
    const before = await this.editable(id);
    if (before.status === 'IN_PROGRESS') throw new ConflictException('La mission est déjà commencée');
    if (driverId) await this.checkDriver(driverId);
    return this.change(before, { driverId, status: driverId ? 'PLANNED' : 'DRAFT' }, actor);
  }

  /** Seule une mission jamais commencée se supprime ; sinon on l'annule. */
  async remove(id: string, actor: AuthUser) {
    const before = await this.get(id);
    if (before.startedAt || (await this.prisma.waybill.count({ where: { missionId: id } }))) {
      throw new ConflictException('Mission commencée : annulez-la au lieu de la supprimer');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.mission.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: ENTITY, entityId: id, before }, tx);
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
      orderBy: { pickupAt: 'asc' },
    });
  }

  async getMine(id: string, driverId: string) {
    const mission = await this.prisma.mission.findFirst({ where: { id, driverId }, include: FOR_DRIVER });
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
    const { client: _client, ...mission } = before;
    const now = new Date();
    const data: Prisma.MissionUncheckedUpdateInput =
      step === 'start' ? { status: 'IN_PROGRESS', startedAt: now }
      : step === 'deliver' ? { status: 'DELIVERED', deliveredAt: now }
      : { [field!]: now };
    await this.change(mission, data, user);
    return this.getMine(id, driverId);
  }

  // ---------- règles ----------

  private async change(before: { id: string }, data: Prisma.MissionUncheckedUpdateInput, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const after: Mission = await tx.mission.update({ where: { id: before.id }, data });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: before.id, before, after }, tx);
    });
    return this.get(before.id);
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
