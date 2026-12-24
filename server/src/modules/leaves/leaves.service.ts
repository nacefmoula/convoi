import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Leave, LeaveStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, daysBetween, formatDay, parisMidnight, toDate, today } from '../../common/dates';
import { LEAVE_NOTE } from '../../common/leave-rights';
import { lockRows } from '../../common/lock';
import { daysOff, workingDays } from '../../common/working-days';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { LeaveCountersService } from './leave-counters.service';
import { ApproveLeaveDto, CountLeaveDto, CreateLeaveDto, LeavePeriodDto, ListLeavesDto } from './leaves.dto';

const ENTITY = 'Leave';
const MAX_DAYS = 366;
/** Un arrêt maladie se déclare souvent après coup. */
const SICK_LEAVE_BACK = 30;
const HELD: LeaveStatus[] = ['PENDING', 'APPROVED'];

const INCLUDE = {
  driver: { select: { id: true, leftOn: true, user: { select: { firstName: true, lastName: true } } } },
  decidedBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.LeaveInclude;

/**
 * Congés. Le compteur (`LeaveCountersService`) est recalculé à chaque lecture d'après les congés validés : rien à débiter ni à
 * recréditer. Une demande qui dépasse le solde est signalée, jamais bloquée. Toute écriture verrouille d'abord la fiche du conducteur.
 */
@Injectable()
export class LeavesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly counters: LeaveCountersService,
  ) {}

  // ---------- conducteur ----------

  async mine(driverId: string) {
    const [rules, counter, items] = await Promise.all([
      this.settings.leaveRules(),
      this.counters.one(driverId),
      this.prisma.leave.findMany({ where: { driverId }, omit: { decidedById: true }, orderBy: { startDate: 'desc' }, take: 100 }),
    ]);
    return {
      // `balance` et `pendingDays` : lus par les applications déjà installées (solde avant les demandes en attente)
      balance: Math.round((counter.remaining + counter.pending) * 100) / 100,
      pendingDays: counter.pending,
      counter,
      note: LEAVE_NOTE,
      items: items.map((leave) => ({ ...leave, days: this.counters.daysOf(leave, rules) })),
    };
  }

  /** Pour l'afficher avant l'envoi : le décompte reste fait par le serveur. */
  async count({ type, ...dto }: CountLeaveDto, driverId: string) {
    const { startDate, endDate } = this.period(dto);
    if (type === 'CONGES_PAYES') return this.counters.preview(driverId, startDate, endDate);
    return { days: workingDays(startDate, endDate), unit: 'OUVRES', excess: null };
  }

  async request({ type, comment, ...dto }: CreateLeaveDto, user: AuthUser) {
    const driverId = user.driverId!;
    const { startDate, endDate } = this.period(dto);
    const oldest = type === 'MALADIE' ? addDays(today(), -SICK_LEAVE_BACK) : today();
    if (startDate < oldest) {
      throw new BadRequestException(type === 'MALADIE' ? `Un arrêt se déclare dans les ${SICK_LEAVE_BACK} jours` : 'La période ne peut pas commencer dans le passé');
    }
    const days = this.counters.daysOf({ type, startDate, endDate }, await this.settings.leaveRules());
    if (!days) throw new BadRequestException('Cette période ne contient que des week-ends ou des jours fériés');

    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'Driver', [driverId]);
      const held = await tx.leave.findMany({ where: { driverId, status: { in: HELD } } });
      const overlap = held.find((leave) => leave.startDate <= endDate && leave.endDate >= startDate);
      if (overlap) {
        const state = overlap.status === 'PENDING' ? 'en attente' : 'validé';
        // Malade pendant ses congés : seul le bureau peut écourter le congé, pour libérer les jours de l'arrêt
        const help = type === 'MALADIE' && overlap.type !== 'MALADIE' ? (overlap.status === 'PENDING' ? ' : retirez d’abord cette demande' : ' : appelez le bureau, qui l’écourtera pour enregistrer votre arrêt') : '';
        throw new ConflictException(`Vous avez déjà un congé ${state} du ${formatDay(overlap.startDate)} au ${formatDay(overlap.endDate)}${help}`);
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
    return { items: await this.present(items), total, page, pageSize };
  }

  async get(id: string) {
    const leave = await this.prisma.leave.findUnique({ where: { id }, include: INCLUDE });
    if (!leave) throw new NotFoundException('Demande introuvable');
    return (await this.present([leave]))[0];
  }

  /** Congés validés et en attente de la période, avec les jours non ouvrés à griser. */
  async calendar(dto: LeavePeriodDto) {
    const { startDate, endDate } = this.period(dto);
    const items = await this.prisma.leave.findMany({
      where: { status: { in: HELD }, startDate: { lte: endDate }, endDate: { gte: startDate } },
      include: INCLUDE,
      orderBy: { startDate: 'asc' },
    });
    const rules = await this.settings.leaveRules();
    return { daysOff: daysOff(startDate, endDate), items: items.map((leave) => ({ ...leave, days: this.counters.daysOf(leave, rules) })) };
  }

  /** Même au-delà du solde : la RH voit le dépassement et décide. */
  async approve(id: string, { note, workRelated }: ApproveLeaveDto, actor: AuthUser) {
    await this.change(id, actor, (leave) => {
      if (leave.status !== 'PENDING') throw new ConflictException('Cette demande a déjà été traitée');
      return { status: 'APPROVED', decisionNote: note, workRelated: leave.type === 'MALADIE' && (workRelated ?? leave.workRelated) };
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

  /** Arrêt lié au travail ou non : change les droits acquis pendant l'arrêt, pas la décision. */
  async setWorkRelated(id: string, workRelated: boolean, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.leave.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Demande introuvable');
      if (before.type !== 'MALADIE') throw new BadRequestException('Seul un arrêt maladie peut être lié au travail');
      const after = await tx.leave.update({ where: { id }, data: { workRelated } });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
    });
    return this.get(id);
  }

  /** Écourte un congé validé, même commencé : les jours d'après ne sont plus pris, et peuvent recevoir un arrêt maladie. */
  async shorten(id: string, newEnd: string, note: string, actor: AuthUser) {
    const endDate = toDate(newEnd)!;
    const rules = await this.settings.leaveRules();
    await this.change(id, actor, (leave) => {
      if (leave.status !== 'APPROVED') throw new ConflictException('Seul un congé validé peut être écourté');
      if (endDate >= leave.endDate) throw new BadRequestException(`Le nouveau dernier jour doit précéder le ${formatDay(leave.endDate)}`);
      if (endDate < leave.startDate) throw new BadRequestException('Aucun jour ne resterait : annulez plutôt ce congé');
      const days = this.counters.daysOf({ ...leave, endDate }, rules);
      if (!days) throw new BadRequestException('Il ne resterait que des jours non travaillés : annulez plutôt ce congé');
      return { endDate, days, decisionNote: note };
    });
    return this.get(id);
  }

  /** Annule un congé validé : il ne compte plus dans les jours pris. */
  async cancel(id: string, note: string, actor: AuthUser) {
    await this.change(id, actor, (leave) => {
      if (leave.status !== 'APPROVED') throw new ConflictException('Seul un congé validé peut être annulé');
      return { status: 'CANCELLED', decisionNote: note };
    });
    return this.get(id);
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
    decide: (leave: Leave) => Prisma.LeaveUncheckedUpdateInput,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const found = await tx.leave.findUnique({ where: { id }, select: { driverId: true } });
      if (!found) throw new NotFoundException('Demande introuvable');
      await lockRows(tx, 'Driver', [found.driverId]);
      const before = await tx.leave.findUniqueOrThrow({ where: { id } });
      const data = { ...decide(before), decidedAt: new Date(), decidedById: actor.id };
      const after = await tx.leave.update({ where: { id }, data });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
    });
  }

  /** Jours dans l'unité choisie, compteur du conducteur, dépassement du solde et conséquences d'une demande en attente. */
  private async present(leaves: Prisma.LeaveGetPayload<{ include: typeof INCLUDE }>[]) {
    const [rules, counters] = await Promise.all([this.settings.leaveRules(), this.counters.many([...new Set(leaves.map((l) => l.driverId))])]);
    return Promise.all(leaves.map(async (leave) => {
      const found = counters.get(leave.driverId)!;
      const paid = leave.type === 'CONGES_PAYES';
      return {
        ...(await this.withImpact(leave)),
        days: this.counters.daysOf(leave, rules),
        unit: paid ? rules.unit : 'OUVRES',
        counter: paid ? found.counter : null,
        excess: paid && leave.status === 'PENDING' ? found.excess(leave.id) : null,
      };
    }));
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
