// Coût estimé d'une mission : le moteur « trinôme » du prix de revient (CK x km + (CC + CJ) x jours + péages),
// avec les fiches coûts d'aujourd'hui, les paramètres de l'année de la mission et le gazole de SON jour.
// Le réel prime sur le prévu, valeur par valeur : km, jours et péages.
import { CostYearSettings, Mission } from '@prisma/client';
import { parisDay } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { CostFuelService, FuelReference } from '../cost/cost-fuel.service';
import { driverInput, vehicleInput } from '../cost/cost-inputs';
import { CostSettingsService, YearPack } from '../cost/cost-settings.service';
import { MC_PER_CENT, computeTrip, employerCost, mulDiv, structureShareCents, vehicleCost } from '../cost/engine';
import type { VehicleCost } from '../cost/engine';

export type MissionTransport = Pick<
  Mission,
  'plannedKm' | 'plannedDays' | 'plannedTollsCents' | 'actualKm' | 'actualDays' | 'actualTollsCents' | 'driverId' | 'pickupAt' | 'deliveryAt' | 'deliveredAt'
>;

export interface MissionCost {
  /** `MISSING` : la mission n'a pas pu être chiffrée (le coût compte alors 0 et l'écran le dit). */
  status: 'OK' | 'MISSING';
  /** Pourquoi elle n'est pas chiffrée, ou ce qui a été supposé (jours estimés à 1). */
  reason: string | null;
  /** `REEL` : km figés à la livraison ou corrigés ; `PREVU` : km prévus. */
  basis: 'REEL' | 'PREVU';
  km: number;
  days: number;
  tollsCents: number;
  costCents: number;
  /** Part d'entretien estimée comprise dans le coût, par véhicule (remplacée par les interventions réelles s'il y en a). */
  maintenanceTruckCents: number;
  maintenanceTrailerCents: number;
  truckId: string | null;
  trailerId: string | null;
}

const missing = (reason: string, truckId: string | null, trailerId: string | null): MissionCost => ({
  status: 'MISSING', reason, basis: 'PREVU', km: 0, days: 0, tollsCents: 0, costCents: 0, maintenanceTruckCents: 0, maintenanceTrailerCents: 0, truckId, trailerId,
});

/** Une exécution du calcul : garde en mémoire fiches, paramètres et prix du gazole pour ne pas les relire à chaque mission. */
export class CostingRun {
  private readonly packs = new Map<number, YearPack | null>();
  private readonly fuels = new Map<string, FuelReference | null>();
  private readonly trucks = new Map<string, Awaited<ReturnType<CostingRun['loadTruck']>>>();
  private readonly trailers = new Map<string, Awaited<ReturnType<CostingRun['loadTrailer']>>>();
  private readonly drivers = new Map<string, Awaited<ReturnType<CostingRun['loadDriver']>>>();
  private readonly vehicles = new Map<string, VehicleCost>();
  private readonly employers = new Map<string, ReturnType<typeof employerCost>>();
  private activeTrucks: number | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: CostSettingsService,
    private readonly fuel: CostFuelService,
  ) {}

  private async pack(year: number) {
    if (!this.packs.has(year)) this.packs.set(year, await this.settings.packOrNull(year));
    return this.packs.get(year)!;
  }

  private async fuelOn(settings: CostYearSettings, day: string) {
    const key = `${settings.year}|${day}`;
    if (!this.fuels.has(key)) {
      try {
        this.fuels.set(key, await this.fuel.referenceOn(settings, new Date(`${day}T00:00:00Z`)));
      } catch {
        this.fuels.set(key, null); // aucun prix du gazole : la mission n'est pas chiffrée
      }
    }
    return this.fuels.get(key)!;
  }

  private loadTruck(id: string) {
    return this.prisma.truck.findUnique({ where: { id }, select: { id: true, code: true, costSheet: true } });
  }
  private loadTrailer(id: string) {
    return this.prisma.trailer.findUnique({ where: { id }, select: { id: true, code: true, costSheet: true } });
  }
  private loadDriver(id: string) {
    return this.prisma.driver.findUnique({ where: { id }, select: { id: true, costSheet: true, user: { select: { firstName: true, lastName: true } } } });
  }

  private async truck(id: string) {
    if (!this.trucks.has(id)) this.trucks.set(id, await this.loadTruck(id));
    return this.trucks.get(id)!;
  }
  private async trailer(id: string) {
    if (!this.trailers.has(id)) this.trailers.set(id, await this.loadTrailer(id));
    return this.trailers.get(id)!;
  }
  private async driver(id: string) {
    if (!this.drivers.has(id)) this.drivers.set(id, await this.loadDriver(id));
    return this.drivers.get(id)!;
  }

  private async structureShare(settings: CostYearSettings) {
    this.activeTrucks ??= await this.prisma.truck.count({ where: { status: { not: 'RETIRED' } } });
    return structureShareCents(settings.structureCostCents, this.activeTrucks);
  }

  /** Coûts d'un véhicule au gazole d'un jour (mis en mémoire). `null` : fiche coûts absente ou retirée du calcul. */
  async vehicleCostOn(kind: 'truck' | 'trailer', id: string, year: number, day: string): Promise<{ cost: VehicleCost; code: string } | { error: string }> {
    const pack = await this.pack(year);
    if (!pack) return { error: 'paramètres de prix de revient manquants' };
    const vehicle = kind === 'truck' ? await this.truck(id) : await this.trailer(id);
    if (!vehicle) return { error: kind === 'truck' ? 'camion introuvable' : 'remorque introuvable' };
    if (!vehicle.costSheet?.active) return { error: `fiche coûts manquante : ${kind === 'truck' ? 'camion' : 'remorque'} ${vehicle.code}` };
    const fuel = await this.fuelOn(pack.settings, day);
    if (!fuel) return { error: 'prix du gazole manquant' };
    const key = `${kind}|${id}|${year}|${fuel.day ?? day}`;
    if (!this.vehicles.has(key)) {
      const share = kind === 'truck' ? await this.structureShare(pack.settings) : 0;
      this.vehicles.set(key, vehicleCost(vehicleInput(vehicle.costSheet, pack.settings, fuel.net.netMc, share)));
    }
    return { cost: this.vehicles.get(key)!, code: vehicle.code };
  }

  /** Coût conducteur par jour (CC). */
  private async employerOn(driverId: string, year: number): Promise<{ perDayCents: number } | { error: string }> {
    const pack = await this.pack(year);
    if (!pack) return { error: 'paramètres de prix de revient manquants' };
    const driver = await this.driver(driverId);
    if (!driver) return { error: 'conducteur introuvable' };
    if (!driver.costSheet) return { error: `fiche coûts manquante : conducteur ${driver.user.firstName} ${driver.user.lastName}` };
    const key = `${driverId}|${year}`;
    if (!this.employers.has(key)) this.employers.set(key, employerCost(driverInput(driver.costSheet, pack.settings, pack.contributions, pack.travelRates)));
    return { perDayCents: this.employers.get(key)!.costPerDayCents };
  }

  /** Coût estimé d'une mission, avec le camion et la remorque déjà trouvés. */
  async cost(mission: MissionTransport, truckId: string | null, trailerId: string | null): Promise<MissionCost> {
    const when = mission.deliveredAt ?? mission.deliveryAt ?? mission.pickupAt;
    const day = parisDay(when);
    const year = Number(day.slice(0, 4));
    const actual = mission.actualKm !== null;
    const km = mission.actualKm ?? mission.plannedKm;
    if (km === null) return missing('km non renseignés', truckId, trailerId);
    if (!truckId) return missing('camion inconnu (aucune affectation du conducteur ce jour-là)', null, trailerId);
    if (!mission.driverId) return missing('aucun conducteur', truckId, trailerId);

    const truck = await this.vehicleCostOn('truck', truckId, year, day);
    if ('error' in truck) return missing(truck.error, truckId, trailerId);
    const trailer = trailerId ? await this.vehicleCostOn('trailer', trailerId, year, day) : null;
    if (trailer && 'error' in trailer) return missing(trailer.error, truckId, trailerId);
    const employer = await this.employerOn(mission.driverId, year);
    if ('error' in employer) return missing(employer.error, truckId, trailerId);

    const daysKnown = mission.actualDays ?? mission.plannedDays;
    const days = daysKnown ?? 1;
    const tolls = mission.actualTollsCents ?? mission.plannedTollsCents ?? 0;
    const ckMc = truck.cost.ck.totalMc + (trailer?.cost.ck.totalMc ?? 0);
    const cjCentsPerDay = truck.cost.cj.perDayCents + (trailer?.cost.cj.perDayCents ?? 0);
    const trip = computeTrip({
      mode: 'VIDE', outKm: km, returnKm: 0, outDays: days, returnDays: 0, tollsCents: tolls, returnTollsCents: 0, extraFeesCents: 0,
      ckMc, ccCentsPerDay: employer.perDayCents, cjCentsPerDay,
    });
    return {
      status: 'OK',
      reason: daysKnown === null ? 'jours non renseignés : 1 jour compté' : null,
      basis: actual ? 'REEL' : 'PREVU',
      km, days, tollsCents: tolls,
      costCents: trip.total.totalCents,
      maintenanceTruckCents: mulDiv(km * truck.cost.ck.maintenanceMc, 1, MC_PER_CENT),
      maintenanceTrailerCents: trailer ? mulDiv(km * trailer.cost.ck.maintenanceMc, 1, MC_PER_CENT) : 0,
      truckId, trailerId,
    };
  }

  /** Coût d'un jour d'immobilisation d'un camion (terme CJ seul : loyer, assurance, taxes, parking, structure). */
  async idleDayCents(truckId: string, year: number, day: string): Promise<{ perDayCents: number; code: string } | { error: string }> {
    const found = await this.vehicleCostOn('truck', truckId, year, day);
    return 'error' in found ? found : { perDayCents: found.cost.cj.perDayCents, code: found.code };
  }
}
