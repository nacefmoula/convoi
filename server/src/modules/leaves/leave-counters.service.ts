import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Leave, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { formatDay, toDate, today } from '../../common/dates';
import { assertDriverFileOpen } from '../../common/driver-file';
import { CounterInput, LEAVE_NOTE, LEAVE_ROUNDING, LeaveCounter, LeaveRules, leaveCounter, leaveDays } from '../../common/leave-rights';
import { lockRows } from '../../common/lock';
import { requestKey } from '../../common/resend';
import { workingDays } from '../../common/working-days';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { LeaveAdjustmentDto, LeaveOpeningDto } from './leaves.dto';

type Db = Prisma.TransactionClient;

const SELECT = {
  id: true, hiredAt: true, leftOn: true, leaveOpeningDays: true, leaveOpeningOn: true, leaveOpeningUnit: true,
  leaves: { where: { status: { in: ['PENDING', 'APPROVED'] } }, orderBy: { createdAt: 'asc' } },
  leaveAdjustments: { orderBy: [{ effectiveOn: 'desc' }, { createdAt: 'desc' }], include: { createdBy: { select: { firstName: true, lastName: true } } } },
} satisfies Prisma.DriverSelect;
type Row = Prisma.DriverGetPayload<{ select: typeof SELECT }>;

/** Dépassement du solde par une demande : à montrer, jamais bloquant. */
export interface LeaveExcess {
  /** Jours demandés au-delà du solde. */
  days: number;
  /** Solde avant cette demande (demandes plus anciennes déduites). */
  available: number;
  /** Solde prévu au premier jour du congé, si les droits continuent de s'acquérir. */
  projected: number;
}

const inputOf = (row: Row): CounterInput => ({
  hiredAt: row.hiredAt,
  leftOn: row.leftOn,
  opening: row.leaveOpeningOn && row.leaveOpeningUnit ? { days: Number(row.leaveOpeningDays), on: row.leaveOpeningOn, unit: row.leaveOpeningUnit } : null,
  adjustments: row.leaveAdjustments.map((a) => ({ days: Number(a.days), on: a.effectiveOn, unit: a.unit })),
  approved: row.leaves.filter((l) => l.status === 'APPROVED'),
  pending: row.leaves.filter((l) => l.status === 'PENDING' && l.type === 'CONGES_PAYES'),
});

/** Compteur de congés payés de chaque conducteur : toujours recalculé, jamais stocké. */
@Injectable()
export class LeaveCountersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Compteurs de plusieurs conducteurs, et le dépassement éventuel de chaque demande en attente. */
  async many(driverIds: string[], db: Db = this.prisma) {
    const [rules, rows] = await Promise.all([this.settings.leaveRules(), db.driver.findMany({ where: { id: { in: driverIds } }, select: SELECT })]);
    return new Map(rows.map((row) => [row.id, { counter: leaveCounter(inputOf(row), rules, today()), excess: (id: string) => this.excess(row, rules, id) }]));
  }

  async one(driverId: string, db?: Db): Promise<LeaveCounter> {
    const found = (await this.many([driverId], db)).get(driverId);
    if (!found) throw new NotFoundException('Conducteur introuvable');
    return found.counter;
  }

  /** Avant l'envoi : nombre de jours, et dépassement éventuel du solde. */
  async preview(driverId: string, startDate: Date, endDate: Date) {
    const [rules, row] = await Promise.all([this.settings.leaveRules(), this.prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: SELECT })]);
    const ask = { id: 'nouvelle', type: 'CONGES_PAYES', status: 'PENDING', startDate, endDate } as Leave;
    return { days: leaveDays(startDate, endDate, rules.unit), unit: rules.unit, excess: this.excess({ ...row, leaves: [...row.leaves, ask] }, rules, ask.id) };
  }

  /** Demandes plus anciennes d'abord : une demande n'est pas signalée à cause d'une autre faite après elle. */
  private excess(row: Row, rules: LeaveRules, id: string): LeaveExcess | null {
    const input = inputOf(row);
    const waiting = row.leaves.filter((l) => l.status === 'PENDING' && l.type === 'CONGES_PAYES');
    const at = waiting.findIndex((l) => l.id === id);
    if (at < 0) return null;
    const asked = leaveDays(waiting[at].startDate, waiting[at].endDate, rules.unit);
    const before = (asOf: Date) => leaveCounter({ ...input, pending: waiting.slice(0, at) }, rules, asOf);
    const now = before(today());
    if (!now.from || asked <= now.remaining) return null;
    const later = waiting[at].startDate > today() ? before(waiting[at].startDate).remaining : now.remaining;
    return { days: Math.round((asked - Math.max(0, now.remaining)) * 100) / 100, available: now.remaining, projected: later };
  }

  /** Jours d'un congé : les congés payés suivent l'unité choisie, les autres absences se comptent en jours ouvrés. */
  daysOf({ type, startDate, endDate }: Pick<Leave, 'type' | 'startDate' | 'endDate'>, rules: LeaveRules) {
    return type === 'CONGES_PAYES' ? leaveDays(startDate, endDate, rules.unit) : workingDays(startDate, endDate);
  }

  // ---------- RH ----------

  /** Compteurs des conducteurs qui ne sont pas sortis. */
  async list() {
    const drivers = await this.prisma.driver.findMany({
      where: { status: { not: 'LEFT' } },
      select: { id: true, employeeNo: true, hiredAt: true, user: { select: { firstName: true, lastName: true } } },
      orderBy: [{ user: { lastName: 'asc' } }, { user: { firstName: 'asc' } }],
    });
    const counters = await this.many(drivers.map((d) => d.id));
    return { note: LEAVE_NOTE, items: drivers.map((d) => ({ ...d, counter: counters.get(d.id)!.counter })) };
  }

  async detail(driverId: string) {
    const [rules, row] = await Promise.all([this.settings.leaveRules(), this.prisma.driver.findUnique({ where: { id: driverId }, select: SELECT })]);
    if (!row) throw new NotFoundException('Conducteur introuvable');
    return {
      note: LEAVE_NOTE,
      rounding: LEAVE_ROUNDING,
      counter: leaveCounter(inputOf(row), rules, today()),
      hiredAt: row.hiredAt,
      leftOn: row.leftOn,
      opening: row.leaveOpeningOn && { days: Number(row.leaveOpeningDays), on: row.leaveOpeningOn, unit: row.leaveOpeningUnit },
      adjustments: row.leaveAdjustments.map(({ createdById: _by, driverId: _driver, requestId: _requestId, ...a }) => ({ ...a, days: Number(a.days) })),
    };
  }

  /** Solde repris du bulletin de paie à une date ; `days` absent : le calcul repart de la date d'entrée. */
  async setOpening(driverId: string, { days, on }: LeaveOpeningDto, actor: AuthUser) {
    if ((days === null) !== (on === null)) throw new BadRequestException('Indiquez le nombre de jours et la date du solde initial');
    const { unit } = await this.settings.leaveRules();
    await this.prisma.$transaction(async (tx) => {
      const driver = await this.lock(tx, driverId);
      const date = toDate(on);
      if (date && date > today()) throw new BadRequestException('La date du solde initial est dans le futur');
      if (date && driver.hiredAt && date < driver.hiredAt) throw new BadRequestException(`Le solde initial ne peut pas précéder la date d’entrée (${formatDay(driver.hiredAt)})`);
      const data = { leaveOpeningDays: days, leaveOpeningOn: date ?? null, leaveOpeningUnit: days === null ? null : unit };
      const { leaveOpeningDays, leaveOpeningOn, leaveOpeningUnit } = driver;
      await tx.driver.update({ where: { id: driverId }, data });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Driver', entityId: driverId, before: { leaveOpeningDays, leaveOpeningOn, leaveOpeningUnit }, after: data }, tx);
    });
    return this.detail(driverId);
  }

  /** Correction avec motif ; elle ne se modifie ni ne se supprime, une erreur se compense par un ajustement inverse. */
  async adjust(driverId: string, { days, on, reason, requestId }: LeaveAdjustmentDto, actor: AuthUser) {
    if (!days) throw new BadRequestException('Indiquez un nombre de jours différent de zéro');
    const { unit } = await this.settings.leaveRules();
    await this.prisma.$transaction(async (tx) => {
      const driver = await this.lock(tx, driverId);
      const key = await requestKey(tx, requestId, actor);
      if (key && (await tx.leaveAdjustment.count({ where: { requestId: key } }))) return; // déjà enregistré : seule la réponse s'était perdue
      const effectiveOn = toDate(on) ?? today();
      if (effectiveOn > today()) throw new BadRequestException('La date de l’ajustement est dans le futur');
      const start = driver.leaveOpeningOn ?? driver.hiredAt;
      if (start && effectiveOn < start) throw new BadRequestException(`L’ajustement ne peut pas précéder le début du compteur (${formatDay(start)})`);
      const created = await tx.leaveAdjustment.create({ data: { driverId, days, unit, reason, effectiveOn, requestId: key, createdById: actor.id } });
      await this.audit.log({ actor, action: 'CREATE', entity: 'LeaveAdjustment', entityId: created.id, after: created }, tx);
    });
    return this.detail(driverId);
  }

  private async lock(tx: Db, driverId: string) {
    await lockRows(tx, 'Driver', [driverId]);
    await assertDriverFileOpen(tx, driverId);
    return tx.driver.findUniqueOrThrow({ where: { id: driverId } });
  }
}
