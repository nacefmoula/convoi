// Résultat de gestion : chiffre d'affaires (factures émises HT - avoirs) moins les coûts estimés des missions facturées,
// les interventions et frais réels, et les camions à l'arrêt. Estimation de gestion, pas de la comptabilité.
import { Injectable } from '@nestjs/common';
import { Prisma, VehicleStatus } from '@prisma/client';
import { addDays, parisDay, parisMidnight, toDate, today } from '../../common/dates';
import { daysOff } from '../../common/working-days';
import { toCents } from '../../common/money';
import { PrismaService } from '../../prisma/prisma.service';
import { CostFuelService } from '../cost/cost-fuel.service';
import { CostSettingsService } from '../cost/cost-settings.service';
import { profitOf } from '../quotes/quote-profit';
import { DoubleDays } from './double-days';
import { CostingRun, MissionCost } from './mission-costing';
import { Period, PeriodKind, periodLabel, periodOf } from './period';
import { REVENUE_LINE, Revenue, add, allocateRevenue, dec, sum } from './revenue';

export const TITLE = 'Résultat de gestion (estimé)';
export const DISCLAIMER = 'Outil de gestion, ne remplace pas la comptabilité officielle.';
/** Le carburant et les péages sont des estimations du prix de revient, pas des relevés réels. */
export const ESTIMATE_NOTE = 'Carburant et péages : estimés ; le relevé de carte carburant les remplacera.';

/** Marge et pourcentage d'une ligne ; pas de niveau quand il n'y a ni chiffre d'affaires ni coût. */
const result = (revenueCents: number, costCents: number, alertPpm: number) => {
  const profit = profitOf(costCents, revenueCents, alertPpm);
  return { resultCents: profit.marginCents, resultPercent: profit.marginPercent, level: revenueCents === 0 && costCents === 0 ? null : profit.level };
};

const MISSION = {
  id: true, reference: true, clientId: true, client: { select: { name: true } }, driverId: true, status: true,
  pickupCity: true, deliveryCity: true, pickupAt: true, deliveryAt: true, startedAt: true, deliveredAt: true,
  plannedKm: true, plannedKmSource: true, plannedDays: true, plannedTollsCents: true, actualKm: true, actualDays: true, actualDriverDays: true, actualTollsCents: true,
  costCalculationId: true, returnMode: true, returnLoadedKm: true, gpsPartialKm: true, truckId: true, trailerId: true, loadingMeters: true, loadGroupId: true,
} satisfies Prisma.MissionSelect;
type MissionRow = Prisma.MissionGetPayload<{ select: typeof MISSION }>;
type Group = { id: string; reference: string; missions: MissionRow[] };
type VehicleIds = { truckId: string | null; trailerId: string | null };

const EXPENSE = { driverId: true, category: true, amountTtc: true, vatAmount: true, spentAt: true, customCategory: { select: { includedInEstimate: true } } } satisfies Prisma.ExpenseSelect;
type ExpenseRow = Prisma.ExpenseGetPayload<{ select: typeof EXPENSE }>;

/** Période et ses bornes en heure de Paris (fin exclue). */
interface Scope extends Period {
  startAt: Date;
  endAt: Date;
}

interface Missions {
  /** Facturées ou créditées dans la période. */
  invoiced: MissionRow[];
  /** Celles dont le coût compte ici : première facture émise dans la période. */
  counted: MissionRow[];
  /** Déjà comptées dans une période précédente, mais proches : elles peuvent occuper les mêmes journées. */
  neighbours: MissionRow[];
  /** Livrées, pas encore facturées (les plus récentes), et leur nombre total. */
  pending: MissionRow[];
  pendingTotal: number;
  /** En route ou livrées pendant la période, facturées ou non : le camion roulait. */
  active: MissionRow[];
  groups: Group[];
}

interface Idle {
  byTruck: Map<string, { days: number; cents: number }>;
  workingDays: number;
  warnings: string[];
}

interface Costs {
  ofMission: Map<string, MissionCost>;
  /** Écart entre les interventions réelles et l'entretien estimé, par « truck:id » ou « trailer:id ». */
  maintenance: Map<string, number>;
  expenses: { byTruck: Map<string | null, number>; addedCents: number; includedCents: number; estimatedHt: number };
  charges: { addedCents: number; includedCents: number; withoutVat: number };
  idle: Idle;
}

/** Transport prévu et réel d'une mission, tel que la compta peut le corriger à l'écran. */
const transportOf = (m: MissionRow) => ({
  plannedKm: m.plannedKm, plannedKmSource: m.plannedKmSource, plannedDays: m.plannedDays, plannedTollsCents: m.plannedTollsCents,
  actualKm: m.actualKm, actualDays: m.actualDays, actualDriverDays: m.actualDriverDays, actualTollsCents: m.actualTollsCents, costCalculationId: m.costCalculationId,
  returnMode: m.returnMode, returnLoadedKm: m.returnLoadedKm, gpsPartialKm: m.gpsPartialKm, loadingMeters: m.loadingMeters?.toNumber() ?? null,
});
const routeOf = (m: MissionRow) => `${m.pickupCity} → ${m.deliveryCity}`;
const startOf = (m: MissionRow) => m.startedAt ?? m.pickupAt;
const endOf = (m: MissionRow) => m.deliveredAt ?? m.deliveryAt;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const utcDay = (instant: Date) => new Date(`${parisDay(instant)}T00:00:00Z`);

/** Frais déjà dans l'estimation (carburant, péages, indemnités de déplacement du conducteur) : jamais ajoutés une seconde fois. */
const INCLUDED_EXPENSES = ['CARBURANT', 'PEAGE', 'REPAS', 'HEBERGEMENT'];
const NOT_INVOICED_LIMIT = 300;
/** Marge, en jours, pour retrouver les missions qui touchent celles de la période. */
const NEIGHBOUR_DAYS = 31;

@Injectable()
export class ProfitabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: CostSettingsService,
    private readonly fuel: CostFuelService,
  ) {}

  /** Premier jour d'activité enregistrée (mission, service ou facture émise), en jour de Paris ; null si le logiciel n'a encore rien vu. */
  private async firstActivityDay() {
    const [mission, service, invoice] = await Promise.all([
      this.prisma.mission.aggregate({ where: { status: { in: ['IN_PROGRESS', 'DELIVERED'] } }, _min: { pickupAt: true } }),
      this.prisma.dutySession.aggregate({ _min: { startedAt: true } }),
      this.prisma.invoice.aggregate({ where: { status: 'ISSUED' }, _min: { issueDate: true } }),
    ]);
    const firsts = [mission._min.pickupAt, service._min.startedAt, invoice._min.issueDate].flatMap((d) => (d ? [d.getTime()] : []));
    return firsts.length ? new Date(`${parisDay(new Date(Math.min(...firsts)))}T00:00:00Z`) : null;
  }

  /**
   * Les six dernières périodes, jusqu'à celle qui contient `date` (au plus aujourd'hui) : de quoi dessiner la tendance.
   * Les périodes entièrement antérieures à la première activité ne sont pas renvoyées (il n'y a rien à y voir).
   */
  async trend(kind: PeriodKind, date?: string) {
    const requested = date ? toDate(date)! : today();
    const last = periodOf(kind, requested.getTime() > today().getTime() ? today() : requested);
    const firstDay = await this.firstActivityDay();
    const points: { from: string; label: string; revenueCents: number; costCents: number; resultCents: number; resultPercent: number | null }[] = [];
    for (let back = 5; back >= 0 && firstDay; back--) {
      const f = last.from;
      const anchor = { day: addDays(f, -back), week: addDays(f, -7 * back), month: new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() - back, 1)), year: new Date(Date.UTC(f.getUTCFullYear() - back, 0, 1)) }[kind];
      if (periodOf(kind, anchor).to.getTime() < firstDay.getTime()) continue;
      const one = await this.compute(kind, anchor.toISOString().slice(0, 10));
      points.push({ from: one.period.from, label: one.period.label, revenueCents: one.revenueCents, costCents: one.costs.totalCents, resultCents: one.resultCents, resultPercent: one.resultPercent });
    }
    return { kind, points };
  }

  async compute(kind: PeriodKind, date?: string) {
    const period = periodOf(kind, date ? toDate(date)! : today());
    const scope: Scope = { ...period, startAt: parisMidnight(period.from), endAt: parisMidnight(addDays(period.to, 1)) };
    const run = new CostingRun(this.prisma, this.settings, this.fuel);
    const alertPpm = (await this.settings.packOrNull(period.to.getUTCFullYear()))?.settings.marginAlertPpm ?? 0;

    const revenue = await this.revenue(period);
    const missions = await this.missions(scope, [...revenue.byMission.keys()]);
    const expenses = await this.prisma.expense.findMany({ where: { status: { in: ['APPROVED', 'REIMBURSED'] }, spentAt: { gte: period.from, lte: period.to } }, select: EXPENSE });
    const vehicles = await this.vehicleFinder(missions, expenses);
    const trucks = await this.prisma.truck.findMany({ select: { id: true, code: true, plate: true, status: true }, orderBy: { code: 'asc' } });

    const ofMission = await this.missionCosts(run, missions, vehicles.of);
    const costs: Costs = {
      ofMission,
      maintenance: await this.maintenance(scope, missions.counted.map((m) => ofMission.get(m.id)!)),
      expenses: sortExpenses(expenses, (e) => vehicles.at(e.driverId, new Date(e.spentAt.getTime() + 12 * 3_600_000)).truckId),
      charges: await this.charges(period),
      idle: await this.idle(run, scope, trucks, missions.active.map((m) => ({ truckId: vehicles.of(m).truckId, from: startOf(m), to: m.deliveredAt }))),
    };
    const byMission = missionRows(missions, revenue, costs.ofMission, trucks, alertPpm);
    const byTruck = truckRows(trucks, missions, revenue, costs, alertPpm);
    const pending = missions.pending.map((m) => {
      const c = costs.ofMission.get(m.id)!;
      return {
        id: m.id, reference: m.reference, client: m.client.name, route: routeOf(m), deliveredAt: m.deliveredAt,
        costCents: c.costCents, costStatus: c.status, costNote: c.reason, transport: transportOf(m), group: c.group ?? null,
      };
    });

    const revenueCents = revenue.invoicedCents - revenue.creditedCents;
    const parts = {
      missionsCents: sum(missions.counted.map((m) => costs.ofMission.get(m.id)!.costCents)),
      maintenanceCents: sum(costs.maintenance.values()),
      expensesCents: costs.expenses.addedCents,
      chargesCents: costs.charges.addedCents,
      idleCents: sum([...costs.idle.byTruck.values()].map((t) => t.cents)),
    };
    const totalCents = sum(Object.values(parts));
    const pack = await this.settings.packOrNull(lastDayOf(period).getUTCFullYear());
    return {
      title: TITLE,
      disclaimer: DISCLAIMER,
      estimateNote: ESTIMATE_NOTE,
      period: { kind: period.kind, from: isoDay(period.from), to: isoDay(period.to), label: periodLabel(period) },
      toVerify: !pack || pack.settings.toVerify || pack.contributions.some((c) => c.toVerify) || pack.travelRates.some((r) => r.toVerify),
      alertPpm,
      revenueCents, invoicedCents: revenue.invoicedCents, creditedCents: revenue.creditedCents, unlinkedCents: revenue.unlinkedCents,
      costs: { ...parts, totalCents },
      ...result(revenueCents, totalCents, alertPpm),
      missionCount: missions.counted.length,
      unpricedMissions: missions.counted.filter((m) => costs.ofMission.get(m.id)!.status === 'MISSING').length,
      cash: await this.cash(period),
      includedExpensesCents: costs.expenses.includedCents,
      includedChargesCents: costs.charges.includedCents,
      estimatedHtExpenses: costs.expenses.estimatedHt,
      idle: { workingDays: costs.idle.workingDays, days: sum([...costs.idle.byTruck.values()].map((t) => t.days)), cents: parts.idleCents },
      byTruck, byClient: clientRows(missions, revenue, costs.ofMission, alertPpm), byMission,
      notInvoiced: { count: missions.pendingTotal, shown: pending.length, costCents: sum(pending.map((m) => m.costCents)), missions: pending },
      warnings: [
        ...costs.idle.warnings,
        ...missionWarnings(missions, costs.ofMission),
        ...(await this.doubleDays(missions, costs.ofMission, trucks)),
        ...taxWarnings(costs),
      ],
    };
  }

  /** Factures et avoirs émis dans la période. */
  private async revenue({ from, to }: Period): Promise<Revenue> {
    const documents = await this.prisma.invoice.findMany({
      where: { status: 'ISSUED', issueDate: { gte: from, lte: to } },
      select: { type: true, clientId: true, client: { select: { name: true } }, totalHt: true, creditedInvoiceId: true, lines: { select: REVENUE_LINE } },
    });
    const originals = await this.prisma.invoice.findMany({
      where: { id: { in: documents.flatMap((i) => i.creditedInvoiceId ?? []) } },
      select: { id: true, lines: { select: REVENUE_LINE } },
    });
    return allocateRevenue(documents, new Map(originals.map((o) => [o.id, o.lines])));
  }

  private async missions(scope: Scope, invoicedIds: string[]): Promise<Missions> {
    const issued = { invoice: { type: 'INVOICE', status: 'ISSUED', creditedTtc: { lt: this.prisma.invoice.fields.totalTtc } } } satisfies Prisma.InvoiceLineWhereInput;
    const notInvoiced = { status: 'DELIVERED', deliveredAt: { lt: scope.endAt }, waybills: { none: { invoiceLines: { some: issued } } } } satisfies Prisma.MissionWhereInput;
    const [invoiced, costedHere, pending, pendingTotal, active] = await Promise.all([
      this.prisma.mission.findMany({ where: { id: { in: invoicedIds } }, select: MISSION }),
      this.firstInvoicedIn(scope, invoicedIds),
      this.prisma.mission.findMany({ where: notInvoiced, select: MISSION, orderBy: { deliveredAt: 'desc' }, take: NOT_INVOICED_LIMIT }),
      this.prisma.mission.count({ where: notInvoiced }),
      this.prisma.mission.findMany({
        where: {
          status: { in: ['IN_PROGRESS', 'DELIVERED'] },
          AND: [
            { OR: [{ startedAt: { lt: scope.endAt } }, { startedAt: null, pickupAt: { lt: scope.endAt } }] },
            { OR: [{ deliveredAt: { gte: scope.startAt } }, { deliveredAt: null }] },
          ],
        },
        select: MISSION,
      }),
    ]);
    const counted = invoiced.filter((m) => costedHere.has(m.id));
    const neighbours = await this.neighbours(scope, counted);
    // Chargements groupés : le coût se partage entre TOUTES les missions du groupe, même celles qui ne sont pas dans la période
    const groups = await this.prisma.loadGroup.findMany({
      where: { id: { in: [...new Set([...invoiced, ...pending, ...neighbours].flatMap((m) => m.loadGroupId ?? []))] } },
      select: { id: true, reference: true, missions: { where: { status: { not: 'CANCELLED' } }, select: MISSION } },
    });
    return { invoiced, counted, neighbours, pending, pendingTotal, active, groups };
  }

  /** Le coût d'une mission compte une seule fois : dans la période de sa PREMIÈRE facture émise. */
  private async firstInvoicedIn({ from, to }: Period, missionIds: string[]): Promise<Set<string>> {
    const lines = await this.prisma.invoiceLine.findMany({
      where: { invoice: { type: 'INVOICE', status: 'ISSUED' }, waybill: { missionId: { in: missionIds } } },
      select: { invoice: { select: { issueDate: true } }, waybill: { select: { missionId: true } } },
    });
    const first = new Map<string, number>();
    for (const { invoice, waybill } of lines) {
      const id = waybill!.missionId!;
      first.set(id, Math.min(first.get(id) ?? Infinity, invoice.issueDate!.getTime()));
    }
    return new Set([...first].filter(([, time]) => time >= from.getTime() && time <= to.getTime()).map(([id]) => id));
  }

  private async neighbours({ from }: Period, counted: MissionRow[]): Promise<MissionRow[]> {
    if (!counted.length) return [];
    const dates = counted.flatMap((m) => [startOf(m), endOf(m)]).map((d) => d.getTime());
    return this.prisma.mission.findMany({
      where: {
        id: { notIn: counted.map((m) => m.id) },
        pickupAt: { lte: addDays(new Date(Math.max(...dates)), NEIGHBOUR_DAYS) }, deliveryAt: { gte: addDays(new Date(Math.min(...dates)), -NEIGHBOUR_DAYS) },
        waybills: { some: { invoiceLines: { some: { invoice: { type: 'INVOICE', status: 'ISSUED', issueDate: { lt: from } } } } } },
      },
      select: MISSION,
    });
  }

  /** Camion et remorque : ceux figés à la livraison, sinon ceux de l'affectation du conducteur ce jour-là. */
  private async vehicleFinder({ invoiced, pending, neighbours, active, groups }: Missions, expenses: ExpenseRow[]) {
    const drivers = [...invoiced, ...pending, ...neighbours, ...active, ...groups.flatMap((g) => g.missions), ...expenses].flatMap((m) => m.driverId ?? []);
    const assignments = await this.prisma.assignment.findMany({
      where: { status: { not: 'CANCELLED' }, driverId: { in: [...new Set(drivers)] } },
      select: { driverId: true, truckId: true, trailerId: true, startAt: true, endAt: true },
      orderBy: { startAt: 'desc' },
    });
    const at = (driverId: string | null, on: Date): VehicleIds => {
      const found = driverId ? assignments.find((a) => a.driverId === driverId && a.startAt <= on && a.endAt >= on) : undefined;
      return { truckId: found?.truckId ?? null, trailerId: found?.trailerId ?? null };
    };
    return { at, of: (m: MissionRow): VehicleIds => (m.truckId ? { truckId: m.truckId, trailerId: m.trailerId } : at(m.driverId, endOf(m))) };
  }

  private async missionCosts(run: CostingRun, { invoiced, pending, neighbours, groups }: Missions, vehiclesOf: (m: MissionRow) => VehicleIds): Promise<Map<string, MissionCost>> {
    const costs = new Map<string, MissionCost>();
    for (const group of groups) {
      if (group.missions.length < 2) continue; // seule dans son groupe : calcul habituel
      const vehicles = new Map(group.missions.map((m) => [m.id, vehiclesOf(m)]));
      for (const [id, cost] of await run.groupCosts(group.reference, group.missions, (m) => vehicles.get(m.id)!)) costs.set(id, cost);
    }
    for (const m of [...invoiced, ...pending, ...neighbours]) {
      if (costs.has(m.id)) continue;
      const { truckId, trailerId } = vehiclesOf(m);
      costs.set(m.id, await run.cost(m, truckId, trailerId));
    }
    return costs;
  }

  /** Interventions réelles : elles REMPLACENT l'entretien estimé du véhicule (écart = réel - estimé). */
  private async maintenance({ startAt, endAt }: Scope, counted: MissionCost[]): Promise<Map<string, number>> {
    const query = {
      where: { status: 'CLOSED' as const, costHtCents: { not: null }, closedAt: { gte: startAt, lt: endAt } },
      select: { truckId: true, trailerId: true, costHtCents: true },
    };
    const [breakdowns, requests] = await Promise.all([this.prisma.breakdown.findMany(query), this.prisma.maintenanceRequest.findMany(query)]);
    const gaps = new Map<string, number>();
    for (const i of [...breakdowns, ...requests]) add(gaps, i.truckId ? `truck:${i.truckId}` : `trailer:${i.trailerId}`, i.costHtCents!);
    for (const c of counted) {
      if (gaps.has(`truck:${c.truckId}`)) add(gaps, `truck:${c.truckId}`, -c.maintenanceTruckCents);
      if (gaps.has(`trailer:${c.trailerId}`)) add(gaps, `trailer:${c.trailerId}`, -c.maintenanceTrailerCents);
    }
    return gaps;
  }

  /**
   * Charges de la société. Une nature « déjà comprise dans les frais de structure » est dans le coût journalier des camions : la recompter
   * ferait un doublon. HT = TTC - TVA ; sans TVA saisie, la charge compte pour son TTC (rien à récupérer sans justificatif de TVA).
   */
  private async charges({ from, to }: Period): Promise<Costs['charges']> {
    const charges = await this.prisma.charge.findMany({
      where: { cancelledAt: null, spentOn: { gte: from, lte: to } },
      select: { amountTtcCents: true, vatCents: true, nature: { select: { inStructure: true } } },
    });
    const ht = (rows: typeof charges) => sum(rows.map((c) => c.amountTtcCents - (c.vatCents ?? 0)));
    const added = charges.filter((c) => !c.nature.inStructure);
    return { addedCents: ht(added), includedCents: ht(charges.filter((c) => c.nature.inStructure)), withoutVat: added.filter((c) => c.vatCents === null).length };
  }

  /** Camions à l'arrêt : jours ouvrés sans mission ni service, au terme journalier fixe (CJ). */
  private async idle(run: CostingRun, scope: Scope, trucks: TruckRow[], trips: { truckId: string | null; from: Date; to: Date | null }[]): Promise<Idle> {
    const sessions = await this.prisma.dutySession.findMany({
      where: { startedAt: { lt: scope.endAt }, OR: [{ endedAt: { gte: scope.startAt } }, { endedAt: null }] },
      select: { startedAt: true, endedAt: true, assignment: { select: { truckId: true } } },
    });
    const busy = busyDays([...trips, ...sessions.map((s) => ({ truckId: s.assignment.truckId, from: s.startedAt, to: s.endedAt }))]);
    const last = lastDayOf(scope);
    const workable = workableDays(scope.from, last, await this.firstActivityDay());
    const fleet = await run.fleetDays();
    const idle: Idle = { byTruck: new Map(), workingDays: workable.length, warnings: [] };
    for (const t of trucks) {
      const { from, to } = fleet.get(t.id)!;
      const days = workable.filter((d) => d >= from && (!to || d <= to) && !busy.get(t.id)?.has(d)).length;
      if (!days) continue;
      const one = await run.idleDayCents(t.id, last.getUTCFullYear(), to && to < isoDay(last) ? to : isoDay(last));
      if ('error' in one) idle.warnings.push(`Camion ${t.code} à l'arrêt ${days} j : non chiffré (${one.error})`);
      else idle.byTruck.set(t.id, { days, cents: days * one.perDayCents });
    }
    return idle;
  }

  /** Journées de camion ou de conducteur comptées plusieurs fois. */
  private async doubleDays({ counted, neighbours, groups }: Missions, costs: Map<string, MissionCost>, trucks: TruckRow[]): Promise<string[]> {
    const groupById = new Map(groups.map((g) => [g.id, g.missions]));
    const referenceOf = (m: MissionRow) => costs.get(m.id)!.group?.reference ?? m.reference;
    const here = new Set(counted.map(referenceOf));
    const found = new DoubleDays([...counted, ...neighbours].flatMap((m) => {
      const c = costs.get(m.id)!;
      if (c.status !== 'OK' || !c.truckId || !m.driverId) return [];
      const parts = (c.group ? groupById.get(m.loadGroupId!)! : [m]).map((one) => ({ start: startOf(one), end: endOf(one), days: null }));
      return [{ reference: referenceOf(m), truckId: c.truckId, driverId: m.driverId, parts, truckDays: c.days, driverDays: c.driverDays, here: here.has(referenceOf(m)) }];
    }));
    const codes = new Map(trucks.map((t) => [t.id, t.code]));
    const codeOf = (id: string) => codes.get(id) ?? 'Camion';
    const drivers = await this.prisma.driver.findMany({ where: { id: { in: found.driversToName } }, select: { id: true, user: { select: { firstName: true, lastName: true } } } });
    const names = new Map(drivers.map((d) => [d.id, `${d.user.firstName} ${d.user.lastName}`]));
    return [...found.truckWarnings(codeOf), ...found.driverWarnings((id) => names.get(id) ?? 'Conducteur', codeOf)];
  }

  /** Encaissé et reste à encaisser. Un règlement ou un reste dû est TTC : on le ramène en HT au taux de sa facture (HT / TTC). */
  private async cash({ from, to }: Period) {
    const totals = { totalHt: true, totalTtc: true } as const;
    const [payments, open] = await Promise.all([
      this.prisma.payment.findMany({ where: { paidOn: { gte: from, lte: to } }, select: { amount: true, invoice: { select: totals } } }),
      this.prisma.invoice.findMany({
        where: { type: 'INVOICE', status: 'ISSUED', paymentStatus: { in: ['UNPAID', 'PARTIAL'] } },
        select: { ...totals, creditedTtc: true, paidAmount: true, issueDate: true },
      }),
    ]);
    const toHt = (ttc: Prisma.Decimal, i: { totalHt: Prisma.Decimal; totalTtc: Prisma.Decimal }) => toCents(ttc.mul(i.totalTtc.isZero() ? dec(1) : i.totalHt.div(i.totalTtc)));
    const due = (i: (typeof open)[number]) => Math.max(0, toHt(i.totalTtc.minus(i.creditedTtc).minus(i.paidAmount), i));
    return {
      collectedCents: sum(payments.map((p) => toHt(p.amount, p.invoice))),
      outstandingCents: sum(open.map(due)),
      outstandingPeriodCents: sum(open.filter((i) => i.issueDate && i.issueDate >= from && i.issueDate <= to).map(due)),
    };
  }
}

// ---------- jours ----------

type TruckRow = { id: string; code: string; plate: string; status: VehicleStatus };

/** Dernier jour utile : la fin de la période, sans dépasser aujourd'hui. */
const lastDayOf = ({ to }: Period) => new Date(Math.min(to.getTime(), today().getTime()));

/** Jours ouvrés, depuis la toute première activité enregistrée : avant, le logiciel n'était pas utilisé, un camion à l'arrêt n'y coûte rien. */
function workableDays(from: Date, last: Date, firstActivity: Date | null): string[] {
  if (!firstActivity) return [];
  const begin = new Date(Math.max(from.getTime(), firstActivity.getTime()));
  if (begin > last) return [];
  const off = new Set(daysOff(begin, last));
  const days: string[] = [];
  for (let d = begin; d <= last; d = addDays(d, 1)) if (!off.has(isoDay(d))) days.push(isoDay(d));
  return days;
}

/** Jours de Paris où chaque camion a roulé (fin absente : encore en route). */
function busyDays(trips: { truckId: string | null; from: Date; to: Date | null }[]): Map<string, Set<string>> {
  const busy = new Map<string, Set<string>>();
  for (const { truckId, from, to } of trips) {
    if (!truckId) continue;
    const days = busy.get(truckId) ?? new Set<string>();
    const end = utcDay(to ?? new Date());
    for (let d = utcDay(from); d <= end; d = addDays(d, 1)) days.add(isoDay(d));
    busy.set(truckId, days);
  }
  return busy;
}

/** Notes de frais validées, en HT : TTC - TVA de la note si elle est saisie, sinon TTC / 1,2 (estimation). */
function sortExpenses(expenses: ExpenseRow[], truckOf: (e: ExpenseRow) => string | null): Costs['expenses'] {
  const sorted: Costs['expenses'] = { byTruck: new Map(), addedCents: 0, includedCents: 0, estimatedHt: 0 };
  for (const e of expenses) {
    const cents = toCents(e.vatAmount !== null ? e.amountTtc.minus(e.vatAmount) : e.amountTtc.div(1.2));
    // Une catégorie ajoutée dans les Paramètres (rangée sous AUTRE) dit elle-même si le prix de revient la compte déjà
    if (INCLUDED_EXPENSES.includes(e.category) || e.customCategory?.includedInEstimate) {
      sorted.includedCents += cents;
      continue;
    }
    if (e.vatAmount === null) sorted.estimatedHt++;
    sorted.addedCents += cents;
    add(sorted.byTruck, truckOf(e), cents);
  }
  return sorted;
}

// ---------- tableaux ----------

function missionRows({ invoiced, counted }: Missions, revenue: Revenue, costs: Map<string, MissionCost>, trucks: TruckRow[], alertPpm: number) {
  const here = new Set(counted.map((m) => m.id));
  const codes = new Map(trucks.map((t) => [t.id, t.code]));
  return invoiced.map((m) => {
    const c = costs.get(m.id)!;
    const isCounted = here.has(m.id);
    const revenueCents = revenue.byMission.get(m.id)?.cents ?? 0;
    const costCents = isCounted ? c.costCents : 0;
    return {
      id: m.id, reference: m.reference, client: m.client.name, route: routeOf(m), deliveredAt: m.deliveredAt,
      truck: (c.truckId && codes.get(c.truckId)) || null,
      revenueCents, costCents,
      // « OK » chiffrée, « MISSING » non chiffrée, « EARLIER » coût déjà compté dans une période précédente
      costStatus: !isCounted ? 'EARLIER' : c.status, costNote: isCounted ? c.reason : 'coût compté à la période de la première facture',
      basis: c.basis, km: c.km, returnMode: c.returnMode, returnKm: c.returnKm, returnRatePpm: c.returnRatePpm, totalKm: c.totalKm,
      days: c.days, driverDays: c.driverDays, tollsCents: c.tollsCents, transport: transportOf(m), group: c.group ?? null,
      ...result(revenueCents, costCents, alertPpm),
    };
  }).sort((a, b) => a.reference.localeCompare(b.reference));
}

function truckRows(trucks: TruckRow[], { invoiced, counted }: Missions, revenue: Revenue, costs: Costs, alertPpm: number) {
  const byId = new Map(trucks.map((t) => [t.id, t]));
  const row = (truckId: string | null) => ({
    truckId, code: truckId ? (byId.get(truckId)?.code ?? 'Camion') : 'Non rattaché', plate: (truckId && byId.get(truckId)?.plate) || null,
    missions: 0, revenueCents: 0, missionCostCents: 0, maintenanceCents: 0, expensesCents: 0, chargesCents: 0, idleCents: 0, idleDays: 0,
  });
  const rows = new Map(trucks.filter((t) => t.status !== 'RETIRED').map((t) => [t.id as string | null, row(t.id)]));
  const rowFor = (truckId: string | null) => {
    const found = rows.get(truckId) ?? row(truckId);
    rows.set(truckId, found);
    return found;
  };

  const here = new Set(counted.map((m) => m.id));
  for (const m of invoiced) {
    const c = costs.ofMission.get(m.id)!;
    const r = rowFor(c.truckId);
    r.missions += 1;
    r.revenueCents += revenue.byMission.get(m.id)?.cents ?? 0;
    if (here.has(m.id)) r.missionCostCents += c.costCents;
  }
  // Ce qui n'a pas de camion : chiffre d'affaires sans mission, entretien des remorques, charges de la société
  rowFor(null).revenueCents += revenue.unlinkedCents;
  rowFor(null).chargesCents += costs.charges.addedCents;
  for (const [key, cents] of costs.maintenance) {
    const [kind, id] = key.split(':');
    rowFor(kind === 'truck' ? id : null).maintenanceCents += cents;
  }
  for (const [truckId, cents] of costs.expenses.byTruck) rowFor(truckId).expensesCents += cents;
  for (const [truckId, { days, cents }] of costs.idle.byTruck) {
    const r = rowFor(truckId);
    r.idleCents += cents;
    r.idleDays += days;
  }

  return [...rows.values()]
    .filter((r) => r.truckId !== null || r.revenueCents || r.maintenanceCents || r.expensesCents || r.chargesCents || r.missionCostCents)
    .map((r) => {
      const costCents = r.missionCostCents + r.maintenanceCents + r.expensesCents + r.chargesCents + r.idleCents;
      // Ligne « Non rattaché » : du chiffre d'affaires sans camion ni coût, une marge n'aurait aucun sens
      return { ...r, costCents, ...(r.truckId === null ? { resultCents: r.revenueCents - costCents, resultPercent: null, level: null } : result(r.revenueCents, costCents, alertPpm)) };
    })
    .sort((a, b) => (a.truckId === null ? 1 : b.truckId === null ? -1 : a.code.localeCompare(b.code, 'fr')));
}

function clientRows({ counted }: Missions, revenue: Revenue, costs: Map<string, MissionCost>, alertPpm: number) {
  const costOf = new Map<string, number>();
  for (const m of counted) add(costOf, revenue.byMission.get(m.id)?.clientId ?? m.clientId, costs.get(m.id)!.costCents);
  return [...revenue.byClient].map(([clientId, c]) => {
    const costCents = costOf.get(clientId) ?? 0;
    return { clientId, ...c, costCents, ...result(c.revenueCents, costCents, alertPpm) };
  }).sort((a, b) => b.revenueCents - a.revenueCents || a.name.localeCompare(b.name, 'fr'));
}

// ---------- avertissements ----------

/** Missions non chiffrées ou à vérifier ; un chargement groupé n'est signalé qu'une fois. */
function missionWarnings({ counted }: Missions, costs: Map<string, MissionCost>): string[] {
  const single: string[] = [];
  const [equalShares, kmToCheck, severalTrucks] = [new Set<string>(), new Set<string>(), new Set<string>()];
  for (const m of counted) {
    const { status, reason, kmToCheck: gps, group } = costs.get(m.id)!;
    if (status === 'MISSING') single.push(`Mission ${m.reference} non chiffrée : ${reason}`);
    else if (gps && !group) single.push(`Mission ${m.reference}, ${reason}`);
    if (!group) continue;
    if (gps) kmToCheck.add(group.reference);
    if (group.basis === 'EQUAL') equalShares.add(group.reference);
    if (group.severalTrucks) severalTrucks.add(group.reference);
  }
  return [
    ...single,
    ...[...equalShares].map((reference) => `Chargement ${reference} : mètres de plancher manquants, coût partagé à parts égales entre ses missions`),
    ...[...kmToCheck].map((reference) => `Chargement ${reference} : km à vérifier, le GPS a été coupé en route ; les km prévus sont comptés`),
    ...[...severalTrucks].map((reference) => `Chargement ${reference} : ses missions ont été livrées avec des camions différents, le coût d’un seul est compté. Dégroupez-les ou corrigez le camion`),
  ];
}

function taxWarnings({ expenses: { estimatedHt }, charges: { withoutVat } }: Costs): string[] {
  const warnings: string[] = [];
  if (estimatedHt) warnings.push(`${estimatedHt} note(s) de frais sans TVA saisie : montant HT estimé (TTC / 1,2)`);
  if (withoutVat === 1) warnings.push('1 charge de la société sans TVA saisie : comptée pour son montant TTC');
  if (withoutVat > 1) warnings.push(`${withoutVat} charges de la société sans TVA saisie : comptées pour leur montant TTC`);
  return warnings;
}
