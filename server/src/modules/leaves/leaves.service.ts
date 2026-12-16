import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Leave, LeaveStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, daysBetween, formatDay, parisMidnight, toDate, today } from '../../common/dates';
import { lockRows } from '../../common/lock';
import { daysOff, workingDays } from '../../common/working-days';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateLeaveDto, LeavePeriodDto, ListLeavesDto } from './leaves.dto';

const ENTITY = 'Leave';
const MAX_DAYS = 366;
/** Un arrêt maladie se déclare souvent après coup. */
const SICK_LEAVE_BACK = 30;
const HELD: LeaveStatus[] = ['PENDING', 'APPROVED'];

const INCLUDE = {
  driver: { select: { id: true, leaveBalance: true, user: { select: { firstName: true, lastName: true } } } },
  decidedBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.LeaveInclude;

/**
 * Congés. Le solde (`Driver.leaveBalance`) ne compte que les congés payés, en jours ouvrés ; il est débité à la
 * validation et recrédité à l'annulation. Toute écriture verrouille d'abord la fiche du conducteur.
 */
@Injectable()
export class LeavesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------- conducteur ----------

  async mine(driverId: string) {
    const [driver, items] = await this.prisma.$transaction([
      this.prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: { leaveBalance: true } }),
      this.prisma.leave.findMany({ where: { driverId }, omit: { decidedById: true }, orderBy: { startDate: 'desc' }, take: 100 }),
    ]);
    return { balance: driver.leaveBalance, pendingDays: pendingPaidDays(items), items };
  }

  /** Pour l'afficher avant l'envoi : le décompte reste fait par le serveur. */
  count(dto: LeavePeriodDto) {
    const { startDate, endDate } = this.period(dto);
    return { days: workingDays(startDate, endDate) };
  }

  async request({ type, comment, ...dto }: CreateLeaveDto, user: AuthUser) {
    const driverId = user.driverId!;
    const { startDate, endDate } = this.period(dto);
    const oldest = type === 'MALADIE' ? addDays(today(), -SICK_LEAVE_BACK) : today();
    if (startDate < oldest) {
      throw new BadRequestException(type === 'MALADIE' ? `Un arrêt se déclare dans les ${SICK_LEAVE_BACK} jours` : 'La période ne peut pas commencer dans le passé');
    }
    const days = workingDays(startDate, endDate);
    if (!days) throw new BadRequestException('Cette période ne contient que des week-ends ou des jours fériés');

    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'Driver', [driverId]);
      const held = await tx.leave.findMany({ where: { driverId, status: { in: HELD } } });
      const overlap = held.find((leave) => leave.startDate <= endDate && leave.endDate >= startDate);
      if (overlap) {
        const state = overlap.status === 'PENDING' ? 'en attente' : 'validé';
        throw new ConflictException(`Vous avez déjà un congé ${state} du ${formatDay(overlap.startDate)} au ${formatDay(overlap.endDate)}`);
      }
      if (type === 'CONGES_PAYES') {
        const { leaveBalance } = await tx.driver.findUniqueOrThrow({ where: { id: driverId } });
        const available = Number(leaveBalance) - pendingPaidDays(held);
        if (days > available) {
          throw new ConflictException(`Solde insuffisant : ${inDays(days)} demandés, ${inDays(Math.max(0, available))} disponibles (demandes en attente déduites)`);
        }
      }
      const after = await tx.leave.create({ data: { driverId, type, startDate, endDate, days, comment: comment?.trim() || null } });
      await this.audit.log({ actor: user, action: 'CREATE', entity: ENTITY, entityId: after.id, after }, tx);
    });
    return this.mine(driverId);
  }

  /** Le conducteur retire une demande pas encore traitée. Un congé validé s'annule auprès de la RH. */
  async withdraw(id: string, user: AuthUser) {
    const driverId = user.driverId!;
    await this.change(id, user, (leave) => {
      if (leave.driverId !== driverId) throw new NotFoundException('Demande introuvable');
      if (leave.status !== 'PENDING') throw new ConflictException('Cette demande a déjà été traitée : contactez le bureau');
      return { status: 'CANCELLED' };
    });
    return this.mine(driverId);
  }

  // ---------- RH ----------

  async list({ page, pageSize, ...where }: ListLeavesDto) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.leave.findMany({
        where,
        include: INCLUDE,
        // À traiter : la plus ancienne demande d'abord
        orderBy: where.status === 'PENDING' ? { createdAt: 'asc' } : { startDate: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.leave.count({ where }),
    ]);
    return { items: await Promise.all(items.map((leave) => this.withImpact(leave))), total, page, pageSize };
  }

  async get(id: string) {
    const leave = await this.prisma.leave.findUnique({ where: { id }, include: INCLUDE });
    if (!leave) throw new NotFoundException('Demande introuvable');
    return this.withImpact(leave);
  }

  /** Congés validés et en attente de la période, avec les jours non ouvrés à griser. */
  async calendar(dto: LeavePeriodDto) {
    const { startDate, endDate } = this.period(dto);
    const items = await this.prisma.leave.findMany({
      where: { status: { in: HELD }, startDate: { lte: endDate }, endDate: { gte: startDate } },
      include: INCLUDE,
      orderBy: { startDate: 'asc' },
    });
    return { daysOff: daysOff(startDate, endDate), items };
  }

  async approve(id: string, note: string | undefined, actor: AuthUser) {
    await this.change(id, actor, async (leave, tx) => {
      if (leave.status !== 'PENDING') throw new ConflictException('Cette demande a déjà été traitée');
      if (leave.type === 'CONGES_PAYES') await this.moveBalance(tx, leave, -Number(leave.days), actor);
      return { status: 'APPROVED', decisionNote: note };
    });
    return this.get(id);
  }

  async reject(id: string, note: string, actor: AuthUser) {
    await this.change(id, actor, (leave) => {
      if (leave.status !== 'PENDING') throw new ConflictException('Cette demande a déjà été traitée');
      return { status: 'REJECTED', decisionNote: note };
    });
    return this.get(id);
  }

  /** Annule un congé validé : les jours reviennent au solde. */
  async cancel(id: string, note: string, actor: AuthUser) {
    await this.change(id, actor, async (leave, tx) => {
      if (leave.status !== 'APPROVED') throw new ConflictException('Seul un congé validé peut être annulé');
      if (leave.type === 'CONGES_PAYES') await this.moveBalance(tx, leave, Number(leave.days), actor);
      return { status: 'CANCELLED', decisionNote: note };
    });
    return this.get(id);
  }

  async setBalance(driverId: string, balance: number, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'Driver', [driverId]);
      const before = await tx.driver.findUnique({ where: { id: driverId }, select: { leaveBalance: true } });
      if (!before) throw new NotFoundException('Conducteur introuvable');
      await this.saveBalance(tx, driverId, before.leaveBalance, balance, actor);
    });
    return { balance };
  }

  // ---------- règles ----------

  private period(dto: LeavePeriodDto) {
    const [startDate, endDate] = [toDate(dto.startDate)!, toDate(dto.endDate)!];
    if (endDate < startDate) throw new BadRequestException('La date de fin précède la date de début');
    if (daysBetween(startDate, endDate) >= MAX_DAYS) throw new BadRequestException('La période est limitée à un an');
    return { startDate, endDate };
  }

  /** Relit la demande sous verrou, applique la décision et la journalise. */
  private async change(
    id: string,
    actor: AuthUser,
    decide: (leave: Leave, tx: Prisma.TransactionClient) => Prisma.LeaveUncheckedUpdateInput | Promise<Prisma.LeaveUncheckedUpdateInput>,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const found = await tx.leave.findUnique({ where: { id }, select: { driverId: true } });
      if (!found) throw new NotFoundException('Demande introuvable');
      await lockRows(tx, 'Driver', [found.driverId]);
      const before = await tx.leave.findUniqueOrThrow({ where: { id } });
      const data = { ...(await decide(before, tx)), decidedAt: new Date(), decidedById: actor.id };
      const after = await tx.leave.update({ where: { id }, data });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
    });
  }

  private async moveBalance(tx: Prisma.TransactionClient, { driverId }: Leave, change: number, actor: AuthUser) {
    const { leaveBalance } = await tx.driver.findUniqueOrThrow({ where: { id: driverId } });
    const balance = Number(leaveBalance) + change;
    if (balance < 0) throw new ConflictException(`Solde insuffisant : il reste ${inDays(Number(leaveBalance))}. Corrigez le solde ou refusez la demande`);
    await this.saveBalance(tx, driverId, leaveBalance, balance, actor);
  }

  private async saveBalance(tx: Prisma.TransactionClient, driverId: string, before: Prisma.Decimal, balance: number, actor: AuthUser) {
    await tx.driver.update({ where: { id: driverId }, data: { leaveBalance: balance } });
    const entry = { entity: 'Driver', entityId: driverId, before: { leaveBalance: before }, after: { leaveBalance: balance } };
    await this.audit.log({ actor, action: 'UPDATE', ...entry }, tx);
  }

  /** Ce que la RH doit savoir avant de décider : autres absents et missions déjà données sur la période. */
  private async withImpact(leave: Prisma.LeaveGetPayload<{ include: typeof INCLUDE }>) {
    if (leave.status !== 'PENDING') return { ...leave, impact: null };
    const { driverId, startDate, endDate } = leave;
    const [absent, missions] = await this.prisma.$transaction([
      this.prisma.leave.findMany({
        where: { driverId: { not: driverId }, status: 'APPROVED', startDate: { lte: endDate }, endDate: { gte: startDate } },
        distinct: ['driverId'],
        select: { id: true },
      }),
      this.prisma.mission.count({
        where: {
          driverId,
          status: { in: ['PLANNED', 'IN_PROGRESS'] },
          pickupAt: { lt: parisMidnight(addDays(endDate, 1)) },
          deliveryAt: { gte: parisMidnight(startDate) },
        },
      }),
    ]);
    return { ...leave, impact: { absent: absent.length, missions } };
  }
}

const pendingPaidDays = (leaves: Pick<Leave, 'type' | 'status' | 'days'>[]) =>
  leaves.filter((l) => l.type === 'CONGES_PAYES' && l.status === 'PENDING').reduce((sum, l) => sum + Number(l.days), 0);

const inDays = (n: number) => `${n.toLocaleString('fr-FR')} jour${n >= 2 ? 's' : ''}`;
