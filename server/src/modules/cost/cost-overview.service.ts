import { Injectable } from '@nestjs/common';
import { parisDay } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { CostFuelService } from './cost-fuel.service';
import { FleetBase, FleetData, FleetPack, fleetAt, fleetBase, mean } from './cost-fleet';
import { CostSettingsService } from './cost-settings.service';
import { DISCLAIMER } from './cost-trips.service';
import { MC_PER_CENT, fuelNetPrice, mulDiv } from './engine';

const NATIONAL = 'FR';
/** Longueur de la courbe du gazole. */
const SERIES_DAYS = 365;
/** Trajet type du simulateur : Villefranche-sur-Saône → Paris, 470 km (cas de référence du cahier des charges). */
export const SIMULATOR_TRIP_KM = 470;

/** Péages moyens au km (en Mc) sur les trajets calculés : total des péages / total des km, 0 s'il n'y en a pas. */
export function tollsPerKm(calculations: { result: unknown }[]): number {
  let tolls = 0;
  let km = 0;
  for (const c of calculations) {
    const total = (c.result as { trip?: { total?: { km?: number; tollsCents?: number } } }).trip?.total;
    if (total?.km && total.km > 0) {
      km += total.km;
      tolls += total.tollsCents ?? 0;
    }
  }
  return km > 0 ? mulDiv(tolls * MC_PER_CENT, 1, km) : 0;
}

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

    const data = await this.loadFleet();
    const base = fleetBase(pack, data);
    // Un seul chargement des calculs enregistrés : péages moyens au km, et courbe mensuelle
    const calculations = await this.recentCalculations();
    const tollsPerKmMc = tollsPerKm(calculations);
    const fleet = fleetAt(pack, data, base, fuelNetMc, tollsPerKmMc);
    const { truckRows, trailerRows } = fleet;
    const driverRows = base.driverRows;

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
      dashboard: {
        global: fleet.global,
        trucks: fleet.dashboard,
        months: await this.months(settings.fuelZone, calculations),
        fuelSeries: await this.fuelSeries(pack, data, base, tollsPerKmMc),
        // Valeurs de départ du simulateur « et si » : le trajet type du cahier des charges, péages au tarif observé
        simulator: { tripKm: SIMULATOR_TRIP_KM, tripDays: 1, tripTollsCents: mulDiv(tollsPerKmMc * SIMULATOR_TRIP_KM, 1, MC_PER_CENT), emptyKmPct: Math.round(settings.emptyKmRatePpm / 10_000), tollsKnown: tollsPerKmMc > 0 },
      },
    };
  }

  /** Camions, remorques et conducteurs en activité, avec leurs fiches de coûts. */
  async loadFleet(): Promise<FleetData> {
    const [trucks, trailers, drivers] = await Promise.all([
      this.prisma.truck.findMany({ where: { status: { not: 'RETIRED' } }, include: { costSheet: true }, orderBy: { code: 'asc' } }),
      this.prisma.trailer.findMany({ where: { status: { not: 'RETIRED' } }, include: { costSheet: true }, orderBy: { code: 'asc' } }),
      this.prisma.driver.findMany({
        where: { status: 'ACTIVE' },
        include: { costSheet: true, user: { select: { firstName: true, lastName: true } } },
        orderBy: { user: { lastName: 'asc' } },
      }),
    ]);
    // Une fiche inactive (contrat restitué) est gardée pour l'historique mais ne compte plus dans les calculs
    const live = <T extends { costSheet: { active: boolean } | null }>(vehicles: T[]) => vehicles.map((v) => (v.costSheet?.active === false ? { ...v, costSheet: null } : v));
    return { trucks: live(trucks), trailers: live(trailers), drivers };
  }

  /** Calculs enregistrés sur les 12 derniers mois (le résultat figé suffit : coût au km et péages). */
  private recentCalculations() {
    const now = new Date();
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
    return this.prisma.costCalculation.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true, result: true } });
  }

  /**
   * Courbe du gazole : prix TTC de la zone (et de la France) jour par jour, et prix de revient au km de la flotte
   * si le litre avait coûté ce prix-là (seul le carburant change : même conducteur, mêmes véhicules, mêmes paramètres).
   */
  private async fuelSeries(pack: FleetPack, data: FleetData, base: FleetBase, tollsPerKmMc: number) {
    const { settings } = pack;
    const since = new Date(Date.now() - SERIES_DAYS * 86_400_000);
    const rows = await this.prisma.fuelPrice.findMany({
      where: { zone: { in: [settings.fuelZone, NATIONAL] }, day: { gte: since } },
      orderBy: [{ day: 'asc' }, { createdAt: 'asc' }],
      select: { day: true, zone: true, priceTtcMc: true, stationCount: true, source: true },
    });
    const days = new Map<string, { day: string; zoneTtcMc: number | null; nationalTtcMc: number | null; stationCount: number | null; demo: boolean }>();
    for (const r of rows) {
      const day = r.day.toISOString().slice(0, 10);
      const point = days.get(day) ?? { day, zoneTtcMc: null, nationalTtcMc: null, stationCount: null, demo: false };
      // Un jour est « de démonstration » dès qu'un de ses prix l'est : la courbe l'annonce, rien n'est présenté comme un relevé
      if (r.source === 'DEMO') point.demo = true;
      if (r.zone === NATIONAL && settings.fuelZone !== NATIONAL) point.nationalTtcMc = r.priceTtcMc;
      else {
        point.zoneTtcMc = r.priceTtcMc;
        point.stationCount = r.stationCount;
      }
      days.set(day, point);
    }
    return [...days.values()].map((p) => {
      if (p.zoneTtcMc === null) return { ...p, fullPerKmMc: null, fuelNetMc: null };
      const net = fuelNetPrice({
        ttcMc: p.zoneTtcMc,
        vatRecoverable: settings.fuelVatRecoverable,
        vatRatePpm: settings.fuelVatRatePpm,
        cardDiscountPpm: settings.fuelCardDiscountPpm,
        ticpeRefundCentsPerHl: settings.ticpeRefundCentsPerHl,
      });
      return { ...p, fuelNetMc: net.netMc, fullPerKmMc: fleetAt(pack, data, base, net.netMc, tollsPerKmMc).global.fullPerKmMc };
    });
  }

  /**
   * 12 derniers mois : coût au km des calculs enregistrés et prix du gazole.
   * Pas encore de coûts réels (carburant réel, entretien facturé) : la colonne « réel » reste vide.
   */
  private async months(zone: string, calculations: { createdAt: Date; result: unknown }[]) {
    const now = new Date();
    const keys = Array.from({ length: 12 }, (_, i) => parisDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 1))).slice(0, 7));
    const since = new Date(`${keys[0]}-01T00:00:00Z`);
    const prices = await this.prisma.fuelPrice.findMany({ where: { zone, day: { gte: since } }, select: { day: true, priceTtcMc: true } });
    const perKm = (result: unknown) => (result as { trip?: { costPerKmMc?: number | null } }).trip?.costPerKmMc ?? null;
    return keys.map((month) => {
      const costs = calculations.filter((c) => parisDay(c.createdAt).startsWith(month)).flatMap((c) => perKm(c.result) ?? []);
      const fuel = prices.filter((p) => p.day.toISOString().startsWith(month)).map((p) => p.priceTtcMc);
      return { month, calculations: costs.length, plannedPerKmMc: mean(costs), realPerKmMc: null, fuelTtcMc: mean(fuel) };
    });
  }
}
