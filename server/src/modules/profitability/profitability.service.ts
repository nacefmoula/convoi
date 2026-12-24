// Résultat de gestion : chiffre d'affaires (factures émises HT - avoirs) moins les coûts estimés des missions facturées,
// les interventions et frais réels, et les camions à l'arrêt. Estimation de gestion, pas de la comptabilité.
import { Injectable } from '@nestjs/common';
import { CostReturnMode, KmSource, Prisma } from '@prisma/client';
import { addDays, formatDay, parisDay, parisMidnight, toDate, today } from '../../common/dates';
import { TruckTrip, excessDays, tripOf } from '../../common/truck-calendar';
import { daysOff } from '../../common/working-days';
import { PrismaService } from '../../prisma/prisma.service';
import { CostFuelService } from '../cost/cost-fuel.service';
import { CostSettingsService } from '../cost/cost-settings.service';
import { profitOf } from '../quotes/quote-profit';
import { CostingRun, MissionCost } from './mission-costing';
import { PeriodKind, periodLabel, periodOf } from './period';

export const TITLE = 'Résultat de gestion (estimé)';
export const DISCLAIMER = 'Outil de gestion, ne remplace pas la comptabilité officielle.';
/** Le carburant et les péages sont des estimations du prix de revient, pas des relevés réels. */
export const ESTIMATE_NOTE = 'Carburant et péages : estimés ; le relevé de carte carburant les remplacera.';

const dec = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
/** Euros (Decimal) vers centimes entiers. */
const toCents = (euros: Prisma.Decimal.Value) => dec(euros).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
const lineCents = (line: { quantity: Prisma.Decimal.Value; unitPriceHt: Prisma.Decimal.Value }) => toCents(dec(line.quantity).mul(line.unitPriceHt));
const add = <K>(map: Map<K, number>, key: K, value: number) => map.set(key, (map.get(key) ?? 0) + value);
/** Marge et pourcentage d'une ligne ; pas de niveau quand il n'y a ni chiffre d'affaires ni coût. */
const result = (revenueCents: number, costCents: number, alertPpm: number) => {
  const profit = profitOf(costCents, revenueCents, alertPpm);
  return { resultCents: profit.marginCents, resultPercent: profit.marginPercent, level: revenueCents === 0 && costCents === 0 ? null : profit.level };
};

/** Transport prévu et réel d'une mission, tel que la compta peut le corriger à l'écran. */
const transportOf = (m: { plannedKm: number | null; plannedKmSource: KmSource | null; plannedDays: number | null; plannedTollsCents: number | null; actualKm: number | null; actualDays: number | null; actualDriverDays: number | null; actualTollsCents: number | null; costCalculationId: string | null; returnMode: CostReturnMode; returnLoadedKm: number | null; gpsPartialKm: number | null; loadingMeters: Prisma.Decimal | null }) => ({
  plannedKm: m.plannedKm, plannedKmSource: m.plannedKmSource, plannedDays: m.plannedDays, plannedTollsCents: m.plannedTollsCents,
  actualKm: m.actualKm, actualDays: m.actualDays, actualDriverDays: m.actualDriverDays, actualTollsCents: m.actualTollsCents, costCalculationId: m.costCalculationId,
  returnMode: m.returnMode, returnLoadedKm: m.returnLoadedKm, gpsPartialKm: m.gpsPartialKm, loadingMeters: m.loadingMeters?.toNumber() ?? null,
});

/** Frais déjà dans l'estimation (carburant, péages, indemnités de déplacement du conducteur) : jamais ajoutés une seconde fois. */
const INCLUDED_EXPENSES = ['CARBURANT', 'PEAGE', 'REPAS', 'HEBERGEMENT'];
const NOT_INVOICED_LIMIT = 300;
/** Marge, en jours, pour retrouver les missions qui touchent celles de la période. */
const NEIGHBOUR_DAYS = 31;

type Row = {
  key: string | null;
  code: string;
  plate: string | null;
  revenueCents: number;
  missionCostCents: number;
  maintenanceCents: number;
  expensesCents: number;
  chargesCents: number;
  idleCents: number;
  idleDays: number;
  missions: number;
};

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
    const day = date ? toDate(date)! : today();
    const period = periodOf(kind, day);
    const startAt = parisMidnight(period.from);
    const endAt = parisMidnight(addDays(period.to, 1));
    const run = new CostingRun(this.prisma, this.settings, this.fuel);
    const alertPpm = (await this.settings.packOrNull(period.to.getUTCFullYear()))?.settings.marginAlertPpm ?? 0;
    const warnings: string[] = [];

    // ---------- 1. Chiffre d'affaires : factures et avoirs émis dans la période ----------
    const invoices = await this.prisma.invoice.findMany({
      where: { status: 'ISSUED', issueDate: { gte: period.from, lte: period.to } },
      select: {
        id: true, type: true, clientId: true, client: { select: { name: true } }, totalHt: true, creditedInvoiceId: true,
        totalTtc: true, creditedTtc: true, paidAmount: true,
        lines: { select: { quantity: true, unitPriceHt: true, waybill: { select: { missionId: true } } } },
      },
    });
    const originals = await this.prisma.invoice.findMany({
      where: { id: { in: invoices.flatMap((i) => i.creditedInvoiceId ?? []) } },
      select: { id: true, lines: { select: { quantity: true, unitPriceHt: true, waybill: { select: { missionId: true } } } } },
    });
    const originalById = new Map(originals.map((o) => [o.id, o.lines]));

    const missionRevenue = new Map<string, number>();
    const missionClient = new Map<string, string>();
    const clients = new Map<string, { name: string; revenueCents: number; unlinkedCents: number }>();
    let invoicedCents = 0;
    let creditedCents = 0;
    let unlinkedCents = 0;
    for (const invoice of invoices) {
      const credit = invoice.type === 'CREDIT_NOTE';
      const sign = credit ? -1 : 1;
      const total = toCents(invoice.totalHt);
      let allocated = 0;
      if (!credit) {
        for (const line of invoice.lines) {
          const missionId = line.waybill?.missionId;
          if (!missionId) continue;
          const cents = lineCents(line);
          add(missionRevenue, missionId, cents);
          missionClient.set(missionId, invoice.clientId);
          allocated += cents;
        }
        invoicedCents += total;
      } else {
        // Un avoir n'a pas de lettre de voiture : on le répartit comme la facture d'origine
        const lines = originalById.get(invoice.creditedInvoiceId ?? '') ?? [];
        const sum = lines.reduce((s, l) => s + lineCents(l), 0);
        for (const line of lines) {
          const missionId = line.waybill?.missionId;
          if (!missionId || sum <= 0) continue;
          const part = Math.round((total * lineCents(line)) / sum);
          add(missionRevenue, missionId, -part);
          allocated += part;
        }
        creditedCents += total;
      }
      const entry = clients.get(invoice.clientId) ?? { name: invoice.client.name, revenueCents: 0, unlinkedCents: 0 };
      entry.revenueCents += sign * total;
      entry.unlinkedCents += sign * (total - allocated);
      clients.set(invoice.clientId, entry);
      unlinkedCents += sign * (total - allocated);
    }
    const revenueCents = invoicedCents - creditedCents;

    // ---------- 2. Missions concernées ----------
    const missionIds = [...missionRevenue.keys()];
    const firstLines = await this.prisma.invoiceLine.findMany({
      where: { invoice: { type: 'INVOICE', status: 'ISSUED' }, waybill: { missionId: { in: missionIds } } },
      select: { invoice: { select: { issueDate: true } }, waybill: { select: { missionId: true } } },
    });
    // Le coût d'une mission compte une seule fois : dans la période de sa PREMIÈRE facture émise
    const firstIssue = new Map<string, number>();
    for (const { invoice, waybill } of firstLines) {
      const id = waybill!.missionId!;
      const time = invoice.issueDate!.getTime();
      if (!firstIssue.has(id) || time < firstIssue.get(id)!) firstIssue.set(id, time);
    }
    const counted = (id: string) => {
      const first = firstIssue.get(id);
      return first !== undefined && first >= period.from.getTime() && first <= period.to.getTime();
    };

    const missionSelect = {
      id: true, reference: true, clientId: true, client: { select: { name: true } }, driverId: true, status: true,
      pickupCity: true, deliveryCity: true, pickupAt: true, deliveryAt: true, startedAt: true, deliveredAt: true,
      plannedKm: true, plannedKmSource: true, plannedDays: true, plannedTollsCents: true, actualKm: true, actualDays: true, actualDriverDays: true, actualTollsCents: true,
      costCalculationId: true, returnMode: true, returnLoadedKm: true, gpsPartialKm: true, truckId: true, trailerId: true, loadingMeters: true, loadGroupId: true,
    } satisfies Prisma.MissionSelect;
    const invoiced = { invoice: { type: 'INVOICE' as const, status: 'ISSUED' as const, creditedTtc: { lt: this.prisma.invoice.fields.totalTtc } } };
    const [revenueMissions, notInvoiced, notInvoicedTotal, activity, sessions] = await Promise.all([
      this.prisma.mission.findMany({ where: { id: { in: missionIds } }, select: missionSelect }),
      this.prisma.mission.findMany({
        where: { status: 'DELIVERED', deliveredAt: { lt: endAt }, waybills: { none: { invoiceLines: { some: invoiced } } } },
        select: missionSelect, orderBy: { deliveredAt: 'desc' }, take: NOT_INVOICED_LIMIT,
      }),
      this.prisma.mission.count({ where: { status: 'DELIVERED', deliveredAt: { lt: endAt }, waybills: { none: { invoiceLines: { some: invoiced } } } } }),
      this.prisma.mission.findMany({
        where: {
          status: { in: ['IN_PROGRESS', 'DELIVERED'] },
          AND: [
            { OR: [{ startedAt: { lt: endAt } }, { startedAt: null, pickupAt: { lt: endAt } }] },
            { OR: [{ deliveredAt: { gte: startAt } }, { deliveredAt: null }] },
          ],
        },
        select: missionSelect,
      }),
      this.prisma.dutySession.findMany({
        where: { startedAt: { lt: endAt }, OR: [{ endedAt: { gte: startAt } }, { endedAt: null }] },
        select: { startedAt: true, endedAt: true, assignment: { select: { truckId: true } } },
      }),
    ]);

    // Missions voisines, déjà comptées dans une période précédente : elles peuvent occuper les mêmes journées de camion que celles d'ici
    const countedMissions = revenueMissions.filter((m) => counted(m.id));
    const dates = countedMissions.flatMap((m) => [m.startedAt ?? m.pickupAt, m.deliveredAt ?? m.deliveryAt]).map((d) => d.getTime());
    const neighbours = !dates.length ? [] : await this.prisma.mission.findMany({
      where: {
        id: { notIn: countedMissions.map((m) => m.id) },
        pickupAt: { lte: addDays(new Date(Math.max(...dates)), NEIGHBOUR_DAYS) }, deliveryAt: { gte: addDays(new Date(Math.min(...dates)), -NEIGHBOUR_DAYS) },
        waybills: { some: { invoiceLines: { some: { invoice: { type: 'INVOICE', status: 'ISSUED', issueDate: { lt: period.from } } } } } },
      },
      select: missionSelect,
    });

    // ---------- 3. Camion et remorque de chaque mission : figés à la livraison, sinon l'affectation du conducteur ce jour-là ----------
    const whenOf = (m: { deliveredAt: Date | null; deliveryAt: Date }) => m.deliveredAt ?? m.deliveryAt;
    // Chargements groupés : le coût se partage entre TOUTES les missions du groupe, même celles qui ne sont pas dans la période
    const groupIds = [...new Set([...revenueMissions, ...notInvoiced, ...neighbours].flatMap((m) => m.loadGroupId ?? []))];
    const groups = await this.prisma.loadGroup.findMany({
      where: { id: { in: groupIds } },
      select: { id: true, reference: true, missions: { where: { status: { not: 'CANCELLED' } }, select: missionSelect } },
    });
    const all = [...revenueMissions, ...notInvoiced, ...neighbours, ...activity, ...groups.flatMap((g) => g.missions)];
    const drivers = [...new Set(all.flatMap((m) => m.driverId ?? []))];
    const expenses = await this.prisma.expense.findMany({
      where: { status: { in: ['APPROVED', 'REIMBURSED'] }, spentAt: { gte: period.from, lte: period.to } },
      select: { driverId: true, category: true, amountTtc: true, vatAmount: true, spentAt: true, customCategory: { select: { includedInEstimate: true } } },
    });
    const assignments = await this.prisma.assignment.findMany({
      where: { status: { not: 'CANCELLED' }, driverId: { in: [...new Set([...drivers, ...expenses.map((e) => e.driverId)])] } },
      select: { driverId: true, truckId: true, trailerId: true, startAt: true, endAt: true },
      orderBy: { startAt: 'desc' },
    });
    const assignmentAt = (driverId: string | null, at: Date) =>
      driverId ? assignments.find((a) => a.driverId === driverId && a.startAt <= at && a.endAt >= at) : undefined;
    const vehiclesOf = (m: (typeof all)[number]) => {
      if (m.truckId) return { truckId: m.truckId, trailerId: m.trailerId };
      const a = assignmentAt(m.driverId, whenOf(m));
      return { truckId: a?.truckId ?? null, trailerId: a?.trailerId ?? null };
    };

    // ---------- 4. Coût estimé des missions ----------
    const costOf = new Map<string, MissionCost>();
    const vehiclesById = new Map(all.map((m) => [m.id, vehiclesOf(m)]));
    for (const group of groups) {
      if (group.missions.length < 2) continue; // seule dans son groupe : calcul habituel
      const shares = await run.groupCosts(group.reference, group.missions, (m) => vehiclesById.get(m.id)!);
      for (const [id, cost] of shares) costOf.set(id, cost);
    }
    for (const m of [...revenueMissions, ...notInvoiced, ...neighbours]) {
      if (costOf.has(m.id)) continue;
      const { truckId, trailerId } = vehiclesOf(m);
      costOf.set(m.id, await run.cost(m, truckId, trailerId));
    }
    const missionsCostCents = countedMissions.reduce((s, m) => s + costOf.get(m.id)!.costCents, 0);

    // ---------- 5. Interventions réelles : elles REMPLACENT l'entretien estimé du véhicule ----------
    const closed = { status: 'CLOSED' as const, costHtCents: { not: null }, closedAt: { gte: startAt, lt: endAt } };
    const [breakdowns, requests] = await Promise.all([
      this.prisma.breakdown.findMany({ where: closed, select: { truckId: true, trailerId: true, costHtCents: true } }),
      this.prisma.maintenanceRequest.findMany({ where: closed, select: { truckId: true, trailerId: true, costHtCents: true } }),
    ]);
    const realMaintenance = new Map<string, number>(); // clé « truck:id » ou « trailer:id »
    for (const i of [...breakdowns, ...requests]) add(realMaintenance, i.truckId ? `truck:${i.truckId}` : `trailer:${i.trailerId}`, i.costHtCents!);
    const estimatedMaintenance = new Map<string, number>();
    for (const m of countedMissions) {
      const c = costOf.get(m.id)!;
      if (c.status !== 'OK') continue;
      if (c.truckId) add(estimatedMaintenance, `truck:${c.truckId}`, c.maintenanceTruckCents);
      if (c.trailerId) add(estimatedMaintenance, `trailer:${c.trailerId}`, c.maintenanceTrailerCents);
    }
    const maintenanceAdjustment = new Map<string, number>();
    for (const [key, real] of realMaintenance) maintenanceAdjustment.set(key, real - (estimatedMaintenance.get(key) ?? 0));

    // ---------- 6. Notes de frais validées ----------
    const expenseByTruck = new Map<string | null, number>();
    let addedExpensesCents = 0;
    let includedExpensesCents = 0;
    let estimatedHtExpenses = 0; // notes sans TVA saisie : HT = TTC / 1,2 (estimation)
    for (const e of expenses) {
      // Tout l'écran est en HT : TTC - TVA de la note si elle est saisie, sinon TTC / 1,2
      const cents = e.vatAmount !== null ? toCents(e.amountTtc.minus(e.vatAmount)) : toCents(e.amountTtc.div(1.2));
      // Une catégorie ajoutée dans les Paramètres (rangée sous AUTRE) dit elle-même si le prix de revient la compte déjà
      if (INCLUDED_EXPENSES.includes(e.category) || e.customCategory?.includedInEstimate) includedExpensesCents += cents;
      else {
        if (e.vatAmount === null) estimatedHtExpenses++;
        addedExpensesCents += cents;
        add(expenseByTruck, assignmentAt(e.driverId, new Date(e.spentAt.getTime() + 12 * 3_600_000))?.truckId ?? null, cents);
      }
    }

    // ---------- 6 bis. Charges de la société ----------
    // Une nature « déjà comprise dans les frais de structure » est dans le coût journalier des camions : la recompter ferait un doublon.
    // Montant HT = TTC - TVA ; sans TVA saisie, la charge compte pour son TTC (rien à récupérer sans justificatif de TVA).
    const charges = await this.prisma.charge.findMany({
      where: { cancelledAt: null, spentOn: { gte: period.from, lte: period.to } },
      select: { amountTtcCents: true, vatCents: true, nature: { select: { inStructure: true } } },
    });
    let addedChargesCents = 0;
    let includedChargesCents = 0;
    let chargesWithoutVat = 0;
    for (const c of charges) {
      const cents = c.amountTtcCents - (c.vatCents ?? 0);
      if (c.nature.inStructure) includedChargesCents += cents;
      else {
        addedChargesCents += cents;
        if (c.vatCents === null) chargesWithoutVat++;
      }
    }

    // ---------- 7. Camions à l'arrêt : jours ouvrés sans mission ni service ----------
    const trucks = await this.prisma.truck.findMany({ where: { status: { not: 'RETIRED' } }, select: { id: true, code: true, plate: true }, orderBy: { code: 'asc' } });
    const allTrucks = await this.prisma.truck.findMany({ select: { id: true, code: true, plate: true }, orderBy: { code: 'asc' } });
    const trailers = await this.prisma.trailer.findMany({ select: { id: true, code: true } });
    const truckById = new Map(allTrucks.map((t) => [t.id, t]));
    const trailerById = new Map(trailers.map((t) => [t.id, t]));

    // Avant la toute première activité enregistrée (mission, service ou facture), le logiciel n'était pas utilisé : ces jours-là ne coûtent rien ici
    const firstDay = await this.firstActivityDay();
    const last = new Date(Math.min(period.to.getTime(), today().getTime()));
    const begin = new Date(Math.max(period.from.getTime(), firstDay?.getTime() ?? Infinity));
    const workable: string[] = [];
    if (firstDay && begin.getTime() <= last.getTime()) {
      const off = new Set(daysOff(begin, last));
      for (let d = begin; d.getTime() <= last.getTime(); d = addDays(d, 1)) if (!off.has(d.toISOString().slice(0, 10))) workable.push(d.toISOString().slice(0, 10));
    }
    const active = new Map<string, Set<string>>();
    const mark = (truckId: string | null, from: Date, to: Date) => {
      if (!truckId) return;
      const set = active.get(truckId) ?? new Set<string>();
      const end = new Date(`${parisDay(to)}T00:00:00Z`);
      for (let d = new Date(`${parisDay(from)}T00:00:00Z`); d.getTime() <= end.getTime(); d = addDays(d, 1)) set.add(d.toISOString().slice(0, 10));
      active.set(truckId, set);
    };
    for (const m of activity) mark(vehiclesOf(m).truckId, m.startedAt ?? m.pickupAt, m.deliveredAt ?? new Date());
    for (const s of sessions) mark(s.assignment.truckId, s.startedAt, s.endedAt ?? new Date());

    const idle = new Map<string, { days: number; cents: number }>();
    const lastDay = last.toISOString().slice(0, 10);
    const fleet = await run.fleetDays();
    for (const t of allTrucks) {
      const { from, to } = fleet.get(t.id)!;
      const idleDays = workable.filter((d) => d >= from && (!to || d <= to) && !active.get(t.id)?.has(d)).length;
      if (!idleDays) continue;
      const one = await run.idleDayCents(t.id, last.getUTCFullYear(), to && to < lastDay ? to : lastDay);
      if ('error' in one) {
        warnings.push(`Camion ${t.code} à l'arrêt ${idleDays} j : non chiffré (${one.error})`);
        continue;
      }
      idle.set(t.id, { days: idleDays, cents: idleDays * one.perDayCents });
    }
    const idleCents = [...idle.values()].reduce((s, v) => s + v.cents, 0);

    // ---------- 8. Tableaux : par camion, par client, par mission ----------
    const row = (key: string | null, code: string, plate: string | null): Row => ({ key, code, plate, revenueCents: 0, missionCostCents: 0, maintenanceCents: 0, expensesCents: 0, chargesCents: 0, idleCents: 0, idleDays: 0, missions: 0 });
    const rows = new Map<string | null, Row>();
    for (const t of trucks) rows.set(t.id, row(t.id, t.code, t.plate));
    const rowFor = (truckId: string | null) => {
      if (!rows.has(truckId)) {
        const t = truckId ? truckById.get(truckId) : null;
        rows.set(truckId, truckId ? row(truckId, t?.code ?? 'Camion', t?.plate ?? null) : row(null, 'Non rattaché', null));
      }
      return rows.get(truckId)!;
    };

    const clientCost = new Map<string, number>();
    // Chargements groupés à signaler une seule fois : parts égales faute de mètres de plancher, GPS incomplet, plusieurs camions
    const [equalShares, kmToCheck, severalTrucks] = [new Set<string>(), new Set<string>(), new Set<string>()];
    const byMission = revenueMissions.map((m) => {
      const c = costOf.get(m.id)!;
      const isCounted = counted(m.id);
      const truckRow = rowFor(c.truckId);
      const revenue = missionRevenue.get(m.id) ?? 0;
      truckRow.revenueCents += revenue;
      truckRow.missions += 1;
      const cost = isCounted ? c.costCents : 0;
      truckRow.missionCostCents += cost;
      add(clientCost, missionClient.get(m.id) ?? m.clientId, cost);
      if (c.status === 'MISSING' && isCounted) warnings.push(`Mission ${m.reference} non chiffrée : ${c.reason}`);
      if (c.status === 'OK' && c.kmToCheck && isCounted && !c.group) warnings.push(`Mission ${m.reference}, ${c.reason}`);
      if (c.group && c.kmToCheck && isCounted) kmToCheck.add(c.group.reference);
      if (c.group?.basis === 'EQUAL' && isCounted) equalShares.add(c.group.reference);
      if (c.group?.severalTrucks && isCounted) severalTrucks.add(c.group.reference);
      return {
        id: m.id, reference: m.reference, client: m.client.name, route: `${m.pickupCity} → ${m.deliveryCity}`, deliveredAt: m.deliveredAt,
        truck: c.truckId ? (truckById.get(c.truckId)?.code ?? null) : null,
        revenueCents: revenue, costCents: cost,
        // « OK » chiffrée, « MISSING » non chiffrée, « EARLIER » coût déjà compté dans une période précédente
        costStatus: !isCounted ? 'EARLIER' : c.status, costNote: isCounted ? c.reason : 'coût compté à la période de la première facture',
        basis: c.basis, km: c.km, returnMode: c.returnMode, returnKm: c.returnKm, returnRatePpm: c.returnRatePpm, totalKm: c.totalKm,
        days: c.days, driverDays: c.driverDays, tollsCents: c.tollsCents, transport: transportOf(m), group: c.group ?? null,
        ...result(revenue, cost, alertPpm),
      };
    }).sort((a, b) => a.reference.localeCompare(b.reference));
    for (const reference of equalShares) warnings.push(`Chargement ${reference} : mètres de plancher manquants, coût partagé à parts égales entre ses missions`);
    for (const reference of kmToCheck) warnings.push(`Chargement ${reference} : km à vérifier, le GPS a été coupé en route ; les km prévus sont comptés`);
    for (const reference of severalTrucks) warnings.push(`Chargement ${reference} : ses missions ont été livrées avec des camions différents, le coût d’un seul est compté. Dégroupez-les ou corrigez le camion`);
    // Missions qui se touchent (même jour, ou l'une repart le jour où l'autre arrive) : une journée de camion ou de conducteur comptée
    // plusieurs fois se voit. Les deux se contrôlent à part : un camion peut avoir deux conducteurs, un conducteur changer de camion.
    const calendars = { truck: new Map<string, Map<string, TruckTrip>>(), driver: new Map<string, Map<string, TruckTrip>>() };
    const crew = new Map<string, { trucks: Set<string>; drivers: Set<string> }>(); // trajet -> camions et conducteurs
    const here = new Set(countedMissions.map((m) => costOf.get(m.id)!.group?.reference ?? m.reference));
    const groupById = new Map(groups.map((g) => [g.id, g.missions]));
    for (const m of [...countedMissions, ...neighbours]) {
      const c = costOf.get(m.id)!;
      if (c.status !== 'OK' || !c.truckId || !m.driverId) continue;
      const reference = c.group?.reference ?? m.reference;
      const trip = tripOf(reference, (c.group ? groupById.get(m.loadGroupId!)! : [m]).map((one) => ({ start: one.startedAt ?? one.pickupAt, end: whenOf(one), days: null })));
      for (const [calendar, id, days] of [[calendars.truck, c.truckId, c.days], [calendars.driver, m.driverId, c.driverDays]] as const) {
        (calendar.get(id) ?? calendar.set(id, new Map()).get(id)!).set(reference, { ...trip, days });
      }
      const who = crew.get(reference) ?? crew.set(reference, { trucks: new Set(), drivers: new Set() }).get(reference)!;
      who.trucks.add(c.truckId);
      who.drivers.add(m.driverId);
    }
    /** Jours en trop d'un calendrier, sauf ceux déjà signalés dans une période précédente. */
    const excess = (calendar: Map<string, TruckTrip>) => excessDays([...calendar.values()]).filter((e) => e.trips.some((t) => here.has(t.reference)));
    const several = (trips: TruckTrip[], key: 'trucks' | 'drivers') => new Set(trips.flatMap((t) => [...crew.get(t.reference)![key]])).size > 1;
    const when = (e: { from: Date; to: Date }) => (e.from.getTime() === e.to.getTime() ? `le ${formatDay(e.to)}` : `du ${formatDay(e.from)} au ${formatDay(e.to)}`);
    for (const [truckId, calendar] of calendars.truck) {
      for (const e of excess(calendar)) {
        const relay = several(e.trips, 'drivers');
        const what = `${e.days > 1 ? `${e.days} jours${relay ? ' de camion' : ''} comptés` : `1 jour${relay ? ' de camion' : ''} compté`} en trop (${e.trips.map((t) => t.reference).join(', ')})`;
        const advice = relay
          ? 'Plusieurs conducteurs se sont relayés : corrigez les jours réels du camion (0 pour une journée déjà comptée) et gardez ceux de chacun dans « Jours du conducteur »'
          : 'Corrigez leurs jours réels (0 pour une journée déjà comptée), ou groupez-les si c’est le même trajet';
        warnings.push(`${truckById.get(truckId)?.code ?? 'Camion'}, ${when(e)} : ${what}. ${advice}`);
      }
    }
    const driverExcess = [...calendars.driver].flatMap(([driverId, calendar]) => excess(calendar).filter((e) => several(e.trips, 'trucks')).map((e) => ({ driverId, ...e })));
    const names = new Map((await this.prisma.driver.findMany({
      where: { id: { in: driverExcess.map((e) => e.driverId) } }, select: { id: true, user: { select: { firstName: true, lastName: true } } },
    })).map((d) => [d.id, `${d.user.firstName} ${d.user.lastName}`]));
    for (const e of driverExcess) {
      const trips = e.trips.map((t) => `${t.reference} avec ${[...crew.get(t.reference)!.trucks].map((id) => truckById.get(id)?.code).join(' et ')}`).join(', ');
      warnings.push(`${names.get(e.driverId)}, ${when(e)} : ${e.days > 1 ? `${e.days} jours de conducteur comptés` : '1 jour de conducteur compté'} en trop, sur plusieurs camions (${trips}). Corrigez « Jours du conducteur » (0 pour une journée déjà comptée)`);
    }
    rowFor(null).revenueCents += unlinkedCents;
    for (const [key, adjustment] of maintenanceAdjustment) {
      const [kind, id] = key.split(':');
      rowFor(kind === 'truck' ? id : null).maintenanceCents += adjustment;
    }
    for (const [truckId, cents] of expenseByTruck) rowFor(truckId).expensesCents += cents;
    if (addedChargesCents) rowFor(null).chargesCents += addedChargesCents; // elles ne se rattachent pas à un camion
    for (const [truckId, v] of idle) {
      const r = rowFor(truckId);
      r.idleCents += v.cents;
      r.idleDays += v.days;
    }
    const byTruck = [...rows.values()]
      .filter((r) => r.key !== null || r.revenueCents || r.maintenanceCents || r.expensesCents || r.chargesCents || r.missionCostCents)
      .map((r) => {
        const costCents = r.missionCostCents + r.maintenanceCents + r.expensesCents + r.chargesCents + r.idleCents;
        // Ligne « Non rattaché » : du chiffre d'affaires sans camion ni coût, une marge n'aurait aucun sens
        const figures = r.key === null ? { resultCents: r.revenueCents - costCents, resultPercent: null, level: null } : result(r.revenueCents, costCents, alertPpm);
        return { truckId: r.key, code: r.code, plate: r.plate, missions: r.missions, revenueCents: r.revenueCents, missionCostCents: r.missionCostCents,
          maintenanceCents: r.maintenanceCents, expensesCents: r.expensesCents, chargesCents: r.chargesCents, idleCents: r.idleCents, idleDays: r.idleDays, costCents, ...figures };
      })
      .sort((a, b) => (a.truckId === null ? 1 : b.truckId === null ? -1 : a.code.localeCompare(b.code, 'fr')));

    const byClient = [...clients.entries()].map(([clientId, c]) => {
      const costCents = clientCost.get(clientId) ?? 0;
      return { clientId, name: c.name, revenueCents: c.revenueCents, unlinkedCents: c.unlinkedCents, costCents, ...result(c.revenueCents, costCents, alertPpm) };
    }).sort((a, b) => b.revenueCents - a.revenueCents || a.name.localeCompare(b.name, 'fr'));

    // ---------- 9. Livré, pas encore facturé : coût sans chiffre d'affaires, hors résultat ----------
    const pending = notInvoiced.map((m) => {
      const c = costOf.get(m.id)!;
      return {
        id: m.id, reference: m.reference, client: m.client.name, route: `${m.pickupCity} → ${m.deliveryCity}`, deliveredAt: m.deliveredAt,
        costCents: c.costCents, costStatus: c.status, costNote: c.reason, transport: transportOf(m), group: c.group ?? null,
      };
    });
    const pendingCostCents = pending.reduce((s, m) => s + m.costCents, 0);

    // ---------- 10. Encaissé et reste à encaisser (en HT, base « caisse ») ----------
    // Un règlement ou un reste dû est TTC : on le ramène en HT au taux de sa facture (HT / TTC).
    const [payments, open] = await Promise.all([
      this.prisma.payment.findMany({ where: { paidOn: { gte: period.from, lte: period.to } }, select: { amount: true, invoice: { select: { totalHt: true, totalTtc: true } } } }),
      this.prisma.invoice.findMany({ where: { type: 'INVOICE', status: 'ISSUED', paymentStatus: { in: ['UNPAID', 'PARTIAL'] } }, select: { totalHt: true, totalTtc: true, creditedTtc: true, paidAmount: true, issueDate: true } }),
    ]);
    const htShare = (i: { totalHt: Prisma.Decimal; totalTtc: Prisma.Decimal }) => (i.totalTtc.isZero() ? dec(1) : i.totalHt.div(i.totalTtc));
    const collectedCents = payments.reduce((s, p) => s + toCents(p.amount.mul(htShare(p.invoice))), 0);
    const due = (i: { totalHt: Prisma.Decimal; totalTtc: Prisma.Decimal; creditedTtc: Prisma.Decimal; paidAmount: Prisma.Decimal }) =>
      Math.max(0, toCents(i.totalTtc.minus(i.creditedTtc).minus(i.paidAmount).mul(htShare(i))));
    const outstandingCents = open.reduce((s, i) => s + due(i), 0);
    const outstandingPeriodCents = open.filter((i) => i.issueDate && i.issueDate >= period.from && i.issueDate <= period.to).reduce((s, i) => s + due(i), 0);

    if (estimatedHtExpenses) warnings.push(`${estimatedHtExpenses} note(s) de frais sans TVA saisie : montant HT estimé (TTC / 1,2)`);

    if (chargesWithoutVat) warnings.push(chargesWithoutVat > 1 ? `${chargesWithoutVat} charges de la société sans TVA saisie : comptées pour leur montant TTC` : '1 charge de la société sans TVA saisie : comptée pour son montant TTC');

    // ---------- 11. Total ----------
    const maintenanceCents = [...maintenanceAdjustment.values()].reduce((s, v) => s + v, 0);
    const totalCostCents = missionsCostCents + maintenanceCents + addedExpensesCents + addedChargesCents + idleCents;
    const pack = await this.settings.packOrNull(last.getUTCFullYear());
    const unpriced = countedMissions.filter((m) => costOf.get(m.id)!.status === 'MISSING').length;

    return {
      title: TITLE,
      disclaimer: DISCLAIMER,
      estimateNote: ESTIMATE_NOTE,
      period: { kind: period.kind, from: period.from.toISOString().slice(0, 10), to: period.to.toISOString().slice(0, 10), label: periodLabel(period) },
      toVerify: !pack || pack.settings.toVerify || pack.contributions.some((c) => c.toVerify) || pack.travelRates.some((r) => r.toVerify),
      alertPpm,
      revenueCents, invoicedCents, creditedCents, unlinkedCents,
      costs: { missionsCents: missionsCostCents, maintenanceCents, expensesCents: addedExpensesCents, chargesCents: addedChargesCents, idleCents, totalCents: totalCostCents },
      ...result(revenueCents, totalCostCents, alertPpm),
      missionCount: countedMissions.length,
      unpricedMissions: unpriced,
      cash: { collectedCents, outstandingCents, outstandingPeriodCents },
      includedExpensesCents,
      includedChargesCents,
      estimatedHtExpenses,
      idle: { workingDays: workable.length, days: [...idle.values()].reduce((s, v) => s + v.days, 0), cents: idleCents },
      byTruck, byClient, byMission,
      notInvoiced: { count: notInvoicedTotal, shown: pending.length, costCents: pendingCostCents, missions: pending },
      warnings,
    };
  }
}
