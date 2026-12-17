import { Injectable } from '@nestjs/common';
import { parisDay } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { CostFuelService } from './cost-fuel.service';
import { driverInput, vehicleInput } from './cost-inputs';
import { CostSettingsService } from './cost-settings.service';
import { DISCLAIMER } from './cost-trips.service';
import { employerCost, mulDiv, structureShareCents, vehicleCost } from './engine';

const mean = (values: number[]) => (values.length ? mulDiv(values.reduce((a, b) => a + b, 0), 1, values.length) : null);

/**
 * Vue d'ensemble : listes pour le calculateur et les fiches, et le tableau de bord (prix de revient au km et par jour).
 * Le prix de revient complet d'un camion = tracteur + remorque moyenne + conducteur moyen, sur ses km annuels prévus.
 */
@Injectable()
export class CostOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: CostSettingsService,
    private readonly fuel: CostFuelService,
  ) {}

  async overview(year?: number) {
    const pack = await this.settings.packOrNull(year);
    if (!pack) return { disclaimer: DISCLAIMER, configured: false as const };
    const { settings } = pack;

    let fuel = null;
    try {
      fuel = await this.fuel.reference(settings);
    } catch {
      fuel = null; // pas de prix : le carburant est compté à 0 et l'écran le signale
    }
    const fuelNetMc = fuel?.net.netMc ?? 0;

    const [trucks, trailers, drivers] = await Promise.all([
      this.prisma.truck.findMany({ where: { status: { not: 'RETIRED' } }, include: { costSheet: true }, orderBy: { code: 'asc' } }),
      this.prisma.trailer.findMany({ where: { status: { not: 'RETIRED' } }, include: { costSheet: true }, orderBy: { code: 'asc' } }),
      this.prisma.driver.findMany({
        where: { status: 'ACTIVE' },
        include: { costSheet: true, user: { select: { firstName: true, lastName: true } } },
        orderBy: { user: { lastName: 'asc' } },
      }),
    ]);

    const share = structureShareCents(settings.structureCostCents, trucks.length);
    const truckRows = trucks.map((t) => {
      const costs = t.costSheet ? vehicleCost(vehicleInput(t.costSheet, settings, fuelNetMc, share)) : null;
      return { id: t.id, code: t.code, plate: t.plate, label: [t.brand, t.model].join(' '), status: t.status, hasSheet: !!t.costSheet, sheet: t.costSheet, costs };
    });
    const trailerRows = trailers.map((t) => {
      const costs = t.costSheet ? vehicleCost(vehicleInput(t.costSheet, settings, fuelNetMc, 0)) : null;
      return { id: t.id, code: t.code, plate: t.plate, label: [t.kind, t.brand].filter(Boolean).join(' '), status: t.status, hasSheet: !!t.costSheet, sheet: t.costSheet, costs };
    });
    const driverRows = drivers.map((d) => {
      const employer = d.costSheet ? employerCost(driverInput(d.costSheet, settings, pack.contributions, pack.travelRates)) : null;
      return {
        id: d.id,
        name: `${d.user.firstName} ${d.user.lastName}`,
        hasSheet: !!d.costSheet,
        reductionsMissing: !!d.costSheet && d.costSheet.reductionsAnnualCents === 0,
        employerCostAnnualCents: employer?.employerCostAnnualCents ?? null,
        costPerDayCents: employer?.costPerDayCents ?? null,
      };
    });

    // Ensemble moyen : conducteur et remorque moyens, pour comparer les camions entre eux
    const ccAvg = mean(driverRows.flatMap((d) => (d.costPerDayCents === null ? [] : [d.costPerDayCents]))) ?? 0;
    const trailerCj = mean(trailerRows.flatMap((t) => (t.costs ? [t.costs.cj.perDayCents] : []))) ?? 0;
    const trailerCk = mean(trailerRows.flatMap((t) => (t.costs ? [t.costs.ck.totalMc] : []))) ?? 0;

    const dashboard = truckRows.map((t) => {
      if (!t.costs || !t.sheet) return { id: t.id, code: t.code, plate: t.plate, label: t.label, status: t.status, hasSheet: t.hasSheet, ckMc: null, cjCentsPerDay: null, annualKm: null, fullPerDayCents: null, fullPerKmMc: null };
      const ckMc = t.costs.ck.totalMc + trailerCk;
      const annualKm = t.sheet.annualKm;
      // Coût du jour = véhicules + conducteur + km du jour x CK
      const kmCostPerDay = annualKm ? mulDiv(ckMc * annualKm, 1, 1000 * settings.workedDays) : null;
      const fullPerDayCents = kmCostPerDay === null ? null : t.costs.cj.perDayCents + trailerCj + ccAvg + kmCostPerDay;
      return {
        id: t.id, code: t.code, plate: t.plate, label: t.label, status: t.status, hasSheet: true,
        ckMc, cjCentsPerDay: t.costs.cj.perDayCents + trailerCj, annualKm, fullPerDayCents,
        fullPerKmMc: fullPerDayCents === null || !annualKm ? null : mulDiv(fullPerDayCents * 1000 * settings.workedDays, 1, annualKm),
      };
    });
    const global = {
      trucks: dashboard.filter((t) => t.fullPerDayCents !== null).length,
      fullPerDayCents: mean(dashboard.flatMap((t) => (t.fullPerDayCents === null ? [] : [t.fullPerDayCents]))),
      fullPerKmMc: mean(dashboard.flatMap((t) => (t.fullPerKmMc === null ? [] : [t.fullPerKmMc]))),
      ccCentsPerDay: ccAvg,
      trailerCjCentsPerDay: trailerCj,
    };

    return {
      disclaimer: DISCLAIMER,
      configured: true as const,
      year: settings.year,
      settings,
      toVerify: settings.toVerify || pack.contributions.some((c) => c.toVerify) || pack.travelRates.some((r) => r.toVerify),
      fuel,
      trucks: truckRows.map(({ costs, sheet, ...t }) => ({ ...t, ck: costs?.ck ?? null, cj: costs?.cj ?? null, toVerify: sheet?.toVerify ?? false, warnings: costs?.warnings ?? [] })),
      trailers: trailerRows.map(({ costs, sheet, ...t }) => ({ ...t, ck: costs?.ck ?? null, cj: costs?.cj ?? null, toVerify: sheet?.toVerify ?? false, warnings: costs?.warnings ?? [] })),
      drivers: driverRows,
      dashboard: { global, trucks: dashboard, months: await this.months(settings.fuelZone) },
    };
  }

  /**
   * 12 derniers mois : coût au km des calculs enregistrés et prix du gazole.
   * Pas encore de coûts réels (carburant réel, entretien facturé) : la colonne « réel » reste vide.
   */
  private async months(zone: string) {
    const now = new Date();
    const keys = Array.from({ length: 12 }, (_, i) => parisDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 1))).slice(0, 7));
    const since = new Date(`${keys[0]}-01T00:00:00Z`);
    const [calculations, prices] = await Promise.all([
      this.prisma.costCalculation.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true, result: true } }),
      this.prisma.fuelPrice.findMany({ where: { zone, day: { gte: since } }, select: { day: true, priceTtcMc: true } }),
    ]);
    const perKm = (result: unknown) => (result as { trip?: { costPerKmMc?: number | null } }).trip?.costPerKmMc ?? null;
    return keys.map((month) => {
      const costs = calculations.filter((c) => parisDay(c.createdAt).startsWith(month)).flatMap((c) => perKm(c.result) ?? []);
      const fuel = prices.filter((p) => p.day.toISOString().startsWith(month)).map((p) => p.priceTtcMc);
      return { month, calculations: costs.length, plannedPerKmMc: mean(costs), realPerKmMc: null, fuelTtcMc: mean(fuel) };
    });
  }
}
