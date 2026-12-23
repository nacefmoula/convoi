import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Mission, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { lockRows } from '../../common/lock';
import { nextNumber } from '../../common/numbering';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { GROUP_MISSION, missionLoads } from './mission-loads';

const ENTITY = 'LoadGroup';

/** Groupage : réunir plusieurs missions dans un même chargement (même camion, même trajet). */
@Injectable()
export class LoadGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(id: string) {
    const group = await this.prisma.loadGroup.findUnique({
      where: { id },
      include: { missions: { where: { status: { not: 'CANCELLED' } }, select: GROUP_MISSION, orderBy: { reference: 'asc' } } },
    });
    if (!group) throw new NotFoundException('Chargement introuvable');
    const [first] = group.missions;
    const load = first ? (await missionLoads(this.prisma, [first])).get(first.id) : undefined;
    return { id: group.id, reference: group.reference, createdAt: group.createdAt, load };
  }

  async create(missionIds: string[], actor: AuthUser) {
    const id = await this.prisma.$transaction(async (tx) => {
      const missions = await this.check(tx, missionIds, null);
      const group = await tx.loadGroup.create({ data: { reference: await nextNumber(tx, 'G') } });
      await tx.mission.updateMany({ where: { id: { in: missionIds } }, data: { loadGroupId: group.id } });
      await this.audit.log({ actor, action: 'CREATE', entity: ENTITY, entityId: group.id, after: { reference: group.reference, missions: missions.map((m) => m.reference) } }, tx);
      return group.id;
    });
    return this.get(id);
  }

  /** Remplace la liste des missions du chargement. */
  async setMissions(id: string, missionIds: string[], actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'LoadGroup', [id]);
      const group = await tx.loadGroup.findUnique({ where: { id }, include: { missions: { select: { reference: true }, orderBy: { reference: 'asc' } } } });
      if (!group) throw new NotFoundException('Chargement introuvable');
      const missions = await this.check(tx, missionIds, id);
      await tx.mission.updateMany({ where: { loadGroupId: id, id: { notIn: missionIds } }, data: { loadGroupId: null } });
      await tx.mission.updateMany({ where: { id: { in: missionIds } }, data: { loadGroupId: id } });
      const names = (list: { reference: string }[]) => ({ reference: group.reference, missions: list.map((m) => m.reference) });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before: names(group.missions), after: names(missions) }, tx);
    });
    return this.get(id);
  }

  /** Dégroupe : chaque mission retrouve son propre coût. */
  async remove(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'LoadGroup', [id]);
      await dissolve(tx, this.audit, id, actor);
    });
  }

  /** Missions existantes, non annulées, pas dans un autre chargement, et compatibles : même conducteur, même camion, même période. */
  private async check(tx: Prisma.TransactionClient, ids: string[], groupId: string | null) {
    await lockRows(tx, 'Mission', ids);
    const missions = await tx.mission.findMany({ where: { id: { in: ids } }, include: { loadGroup: { select: { reference: true } } }, orderBy: { reference: 'asc' } });
    if (missions.length !== ids.length) throw new NotFoundException('Mission introuvable');
    const cancelled = missions.find((m) => m.status === 'CANCELLED');
    if (cancelled) throw new ConflictException(`La mission ${cancelled.reference} est annulée`);
    const elsewhere = missions.find((m) => m.loadGroupId && m.loadGroupId !== groupId);
    if (elsewhere) throw new ConflictException(`La mission ${elsewhere.reference} fait déjà partie du chargement ${elsewhere.loadGroup!.reference}`);
    const reason = groupMismatch(missions);
    if (reason) throw new BadRequestException(reason);
    return missions;
  }
}

/** Ce qui rend des missions compatibles ou non : à revérifier dès que l'une de ces valeurs change. */
export const GROUP_KEYS = ['driverId', 'truckId', 'pickupAt', 'deliveryAt'] as const;

/** Pourquoi ces missions ne forment pas un seul trajet ; null si elles le peuvent. */
export function groupMismatch(missions: Pick<Mission, (typeof GROUP_KEYS)[number] | 'deliveredAt'>[]): string | null {
  const distinct = (key: 'driverId' | 'truckId') => new Set(missions.flatMap((m) => m[key] ?? [])).size;
  if (distinct('driverId') > 1) return 'Un chargement groupé roule avec un seul camion : choisissez des missions du même conducteur';
  if (distinct('truckId') > 1) return 'Un chargement groupé roule avec un seul camion : ces missions en ont plusieurs';
  const lastPickup = Math.max(...missions.map((m) => m.pickupAt.getTime()));
  const firstEnd = Math.min(...missions.map((m) => (m.deliveredAt && m.deliveredAt > m.deliveryAt ? m.deliveredAt : m.deliveryAt).getTime()));
  return lastPickup > firstEnd ? 'Ces missions ne se font pas en même temps : un chargement groupé, c’est un seul trajet' : null;
}

/** Supprime le groupe ; ses missions restent, chacune seule. */
async function dissolve(tx: Prisma.TransactionClient, audit: AuditService, id: string, actor: AuthUser) {
  const group = await tx.loadGroup.findUnique({ where: { id }, include: { missions: { select: { reference: true }, orderBy: { reference: 'asc' } } } });
  if (!group) throw new NotFoundException('Chargement introuvable');
  await tx.mission.updateMany({ where: { loadGroupId: id }, data: { loadGroupId: null } });
  await tx.loadGroup.delete({ where: { id } });
  await audit.log({ actor, action: 'DELETE', entity: ENTITY, entityId: id, before: { reference: group.reference, missions: group.missions.map((m) => m.reference) } }, tx);
}

/** Après l'annulation ou la suppression d'une mission groupée : un chargement d'une seule mission n'en est plus un. */
export async function leaveGroup(tx: Prisma.TransactionClient, audit: AuditService, mission: Pick<Mission, 'loadGroupId'>, actor: AuthUser) {
  if (!mission.loadGroupId) return;
  if ((await tx.mission.count({ where: { loadGroupId: mission.loadGroupId, status: { not: 'CANCELLED' } } })) < 2) {
    await dissolve(tx, audit, mission.loadGroupId, actor);
  }
}
