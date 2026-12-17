// Prix de revient de la flotte : calcul pur (sans base de données), partagé par le tableau de bord,
// la courbe du gazole et le simulateur « et si ». Un seul calcul, donc des chiffres qui concordent partout.
import { CostContribution, CostTravelRate, CostYearSettings, DriverCostSheet, VehicleCostSheet } from '@prisma/client';
import { driverInput, vehicleInput } from './cost-inputs';
import { MC_PER_CENT, employerCost, mulDiv, structureShareCents, vehicleCost } from './engine';

export const mean = (values: number[]) => (values.length ? mulDiv(values.reduce((a, b) => a + b, 0), 1, values.length) : null);

export interface FleetData {
  trucks: { id: string; code: string; plate: string; brand: string; model: string; status: string; costSheet: VehicleCostSheet | null }[];
  trailers: { id: string; code: string; plate: string; kind: string | null; brand: string | null; status: string; costSheet: VehicleCostSheet | null }[];
  drivers: { id: string; costSheet: DriverCostSheet | null; user: { firstName: string; lastName: string } }[];
}

export interface FleetPack {
  settings: CostYearSettings;
  contributions: CostContribution[];
  travelRates: CostTravelRate[];
}

/** Postes d'un jour de travail, en centimes. `tollsCents` s'ajoute : il n'est pas compris dans le prix de revient du jour. */
export interface Breakdown {
  fuelCents: number;
  driverCents: number;
  vehicleCents: number;
  structureCents: number;
  tollsCents: number;
}

/** Les salaires du bulletin augmentent ; avantages, frais de déplacement et allègements restent ceux de la fiche. */
export function withSalaryRaise(sheet: DriverCostSheet, pct: number): DriverCostSheet {
  if (!pct) return sheet;
  const up = (cents: number) => mulDiv(cents, 100 + pct, 100);
  return {
    ...sheet,
    baseMonthlyCents: up(sheet.baseMonthlyCents),
    overtimeMonthlyCents: up(sheet.overtimeMonthlyCents),
    seniorityBonusAnnualCents: up(sheet.seniorityBonusAnnualCents),
    thirteenthMonthAnnualCents: up(sheet.thirteenthMonthAnnualCents),
    otherBonusesAnnualCents: up(sheet.otherBonusesAnnualCents),
  };
}

/** Partie du calcul qui ne dépend pas du prix du gazole : le conducteur moyen. */
export function fleetBase(pack: FleetPack, data: FleetData, salaryPct = 0) {
  const { settings } = pack;
  const driverRows = data.drivers.map((d) => {
    const employer = d.costSheet ? employerCost(driverInput(withSalaryRaise(d.costSheet, salaryPct), settings, pack.contributions, pack.travelRates)) : null;
    return {
      id: d.id,
      name: `${d.user.firstName} ${d.user.lastName}`,
      hasSheet: !!d.costSheet,
      reductionsMissing: !!d.costSheet && d.costSheet.reductionsAnnualCents === 0,
      employerCostAnnualCents: employer?.employerCostAnnualCents ?? null,
      costPerDayCents: employer?.costPerDayCents ?? null,
    };
  });
  return {
    driverRows,
    ccAvg: mean(driverRows.flatMap((d) => (d.costPerDayCents === null ? [] : [d.costPerDayCents]))) ?? 0,
  };
}
export type FleetBase = ReturnType<typeof fleetBase>;

/**
 * Camions et ensemble de la flotte pour un prix du litre donné. Le prix de revient complet d'un camion =
 * tracteur + remorque moyenne + conducteur moyen, sur ses km annuels prévus.
 * `tollsPerKmMc` : péages moyens au km observés sur les trajets calculés (0 si aucun).
 */
export function fleetAt(pack: FleetPack, data: FleetData, base: FleetBase, fuelNetMc: number, tollsPerKmMc = 0) {
  const { settings } = pack;
  const share = structureShareCents(settings.structureCostCents, data.trucks.length);
  const wd = settings.workedDays;

  const trailerRows = data.trailers.map((t) => {
    const costs = t.costSheet ? vehicleCost(vehicleInput(t.costSheet, settings, fuelNetMc, 0)) : null;
    return { id: t.id, code: t.code, plate: t.plate, label: [t.kind, t.brand].filter(Boolean).join(' '), status: t.status, hasSheet: !!t.costSheet, sheet: t.costSheet, costs };
  });
  // Remorque moyenne, pour comparer les camions entre eux
  const trailerCj = mean(trailerRows.flatMap((t) => (t.costs ? [t.costs.cj.perDayCents] : []))) ?? 0;
  const trailerCk = mean(trailerRows.flatMap((t) => (t.costs ? [t.costs.ck.totalMc] : []))) ?? 0;

  const truckRows = data.trucks.map((t) => {
    const costs = t.costSheet ? vehicleCost(vehicleInput(t.costSheet, settings, fuelNetMc, share)) : null;
    return { id: t.id, code: t.code, plate: t.plate, label: [t.brand, t.model].join(' '), status: t.status, hasSheet: !!t.costSheet, sheet: t.costSheet, costs };
  });

  const dashboard = truckRows.map((t) => {
    if (!t.costs || !t.sheet) {
      return { id: t.id, code: t.code, plate: t.plate, label: t.label, status: t.status, hasSheet: t.hasSheet, ckMc: null, cjCentsPerDay: null, annualKm: null, fullPerDayCents: null, fullPerKmMc: null, breakdown: null as Breakdown | null };
    }
    const ckMc = t.costs.ck.totalMc + trailerCk;
    const annualKm = t.sheet.annualKm;
    // Coût du jour = véhicules + conducteur + km du jour x CK
    const kmCostPerDay = annualKm ? mulDiv(ckMc * annualKm, 1, MC_PER_CENT * wd) : null;
    const cjCentsPerDay = t.costs.cj.perDayCents + trailerCj;
    const fullPerDayCents = kmCostPerDay === null ? null : cjCentsPerDay + base.ccAvg + kmCostPerDay;

    let breakdown: Breakdown | null = null;
    if (fullPerDayCents !== null && annualKm) {
      const fuelCents = mulDiv(t.costs.ck.fuelMc * annualKm, 1, MC_PER_CENT * wd);
      const structureCents = mulDiv(t.costs.cj.structureAnnualCents, 1, wd);
      // « Véhicule » = le reste (loyers, assurance, taxes, pneus, entretien, remorque) : la somme retombe exactement sur le total
      breakdown = {
        fuelCents,
        driverCents: base.ccAvg,
        structureCents,
        vehicleCents: fullPerDayCents - fuelCents - base.ccAvg - structureCents,
        tollsCents: mulDiv(tollsPerKmMc * annualKm, 1, MC_PER_CENT * wd),
      };
    }
    return {
      id: t.id, code: t.code, plate: t.plate, label: t.label, status: t.status, hasSheet: true,
      ckMc, cjCentsPerDay, annualKm, fullPerDayCents,
      fullPerKmMc: fullPerDayCents === null || !annualKm ? null : mulDiv(fullPerDayCents * MC_PER_CENT * wd, 1, annualKm),
      breakdown,
    };
  });

  const withTotal = dashboard.filter((t) => t.fullPerDayCents !== null);
  const parts = withTotal.flatMap((t) => (t.breakdown ? [t.breakdown] : []));
  const avg = (pick: (b: Breakdown) => number) => mean(parts.map(pick));
  const global = {
    trucks: withTotal.length,
    fullPerDayCents: mean(withTotal.map((t) => t.fullPerDayCents as number)),
    fullPerKmMc: mean(dashboard.flatMap((t) => (t.fullPerKmMc === null ? [] : [t.fullPerKmMc]))),
    ccCentsPerDay: base.ccAvg,
    trailerCjCentsPerDay: trailerCj,
    breakdown: parts.length
      ? ({ fuelCents: avg((b) => b.fuelCents), driverCents: avg((b) => b.driverCents), vehicleCents: avg((b) => b.vehicleCents), structureCents: avg((b) => b.structureCents), tollsCents: avg((b) => b.tollsCents) } as Breakdown)
      : null,
  };
  // Moyennes de l'ensemble « camion type », pour chiffrer un trajet type dans le simulateur
  const typical = {
    ckMc: mean(dashboard.flatMap((t) => (t.ckMc === null ? [] : [t.ckMc]))),
    cjCentsPerDay: mean(dashboard.flatMap((t) => (t.cjCentsPerDay === null ? [] : [t.cjCentsPerDay]))),
  };
  return { truckRows, trailerRows, dashboard, global, typical };
}
