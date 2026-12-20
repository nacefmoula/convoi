// Coût estimé d'une mission : le moteur « trinôme » du prix de revient (CK x km + (CC + CJ) x jours + péages),
// avec les fiches coûts d'aujourd'hui, les paramètres de l'année de la mission et le gazole de SON jour.
// Le réel prime sur le prévu, valeur par valeur : km, jours et péages.
// Le RETOUR s'ajoute selon le mode de la mission (à vide par défaut, chargé, taux moyen), toujours à partir des km d'ALLER :
// les km GPS s'arrêtent à la livraison, ils ne disent rien du retour.
import { CostReturnMode, CostYearSettings, Mission } from '@prisma/client';
import { formatDay, parisDay } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { CostFuelService, FuelReference } from '../cost/cost-fuel.service';
import { driverInput, vehicleInput } from '../cost/cost-inputs';
import { CostSettingsService, YearPack } from '../cost/cost-settings.service';
import { MC_PER_CENT, computeTrip, employerCost, mulDiv, structureShareCents, vehicleCost } from '../cost/engine';
import type { VehicleCost } from '../cost/engine';

export type MissionTransport = Pick<
  Mission,
  'plannedKm' | 'plannedDays' | 'plannedTollsCents' | 'actualKm' | 'actualDays' | 'actualTollsCents' | 'driverId' | 'pickupAt' | 'deliveryAt' | 'deliveredAt' | 'returnMode' | 'returnLoadedKm'
>;

export interface MissionCost {
  /** `MISSING` : la mission n'a pas pu être chiffrée (le coût compte alors 0 et l'écran le dit). */
  status: 'OK' | 'MISSING';
  /** Pourquoi elle n'est pas chiffrée, ou ce qui a été supposé (jours estimés à 1). */
  reason: string | null;
  /** `REEL` : km figés à la livraison ou corrigés ; `PREVU` : km prévus. */
  basis: 'REEL' | 'PREVU';
  /** Km de l'aller (en charge) : réels sinon prévus. */
  km: number;
  /** Retour : mode choisi sur la mission, km à vide comptés (0 en retour chargé : le coût est réparti) et km totaux comptés. */
  returnMode: CostReturnMode;
  returnKm: number;
  /** Taux de km à vide appliqué (en ppm), seulement en mode « taux moyen ». */
  returnRatePpm: number | null;
  totalKm: number;
  days: number;
  tollsCents: number;
  costCents: number;
  /** Part d'entretien estimée comprise dans le coût, par véhicule (remplacée par les interventions réelles s'il y en a). */
  maintenanceTruckCents: number;
  maintenanceTrailerCents: number;
  truckId: string | null;
  trailerId: string | null;
}

/**
 * Chiffrage d'une mission : le retour repose TOUJOURS sur les km d'aller (`km`), jamais sur le GPS du retour.
 * Jours et péages de la mission couvrent tout le trajet (aller et retour) : rien n'est ajouté pour le retour.
 * - retour à vide : autant de km que l'aller, entièrement dans cette mission ;
 * - taux moyen : km totaux = km en charge / (1 - taux de km à vide de l'entreprise) ;
 * - retour chargé : le trajet complet (aller + retour de même longueur) est réparti avec l'autre chargement, au prorata des km
 *   (`returnLoadedKm`, sinon autant que l'aller : moitié-moitié).
 */
export function missionTrip(i: {
  km: number; days: number; tollsCents: number; returnMode: CostReturnMode; returnLoadedKm: number | null;
  ckMc: number; ccCentsPerDay: number; cjCentsPerDay: number; emptyKmRatePpm: number;
}) {
  return computeTrip({
    mode: i.returnMode, outKm: i.km, returnKm: i.km, outDays: i.days, returnDays: 0, tollsCents: i.tollsCents, returnTollsCents: 0, extraFeesCents: 0,
    ckMc: i.ckMc, ccCentsPerDay: i.ccCentsPerDay, cjCentsPerDay: i.cjCentsPerDay,
    emptyKmRatePpm: i.emptyKmRatePpm,
    share: i.returnMode === 'CHARGE' ? { basis: 'KM', otherKm: i.returnLoadedKm ?? i.km } : undefined,
  });
}

/**
 * Pourquoi la fiche coûts d'un véhicule ne chiffre pas ce jour-là (null : elle compte).
 * Un contrat terminé n'efface pas le passé : la fiche, gardée telle quelle, compte encore jusqu'au dernier jour du contrat inclus.
 */
export function sheetGap(sheet: { active: boolean; leaseEndedOn: Date | null } | null, day: string, who: string): string | null {
  if (!sheet) return `fiche coûts manquante : ${who}`;
  if (sheet.active) return null;
  if (!sheet.leaseEndedOn) return `fiche coûts manquante : ${who}`;
  return day <= sheet.leaseEndedOn.toISOString().slice(0, 10) ? null : `contrat de location terminé le ${formatDay(sheet.leaseEndedOn)} : ${who}`;
}

const missing = (reason: string, truckId: string | null, trailerId: string | null): MissionCost => ({
  status: 'MISSING', reason, basis: 'PREVU', km: 0, returnMode: 'VIDE', returnKm: 0, returnRatePpm: null, totalKm: 0, days: 0, tollsCents: 0, costCents: 0, maintenanceTruckCents: 0, maintenanceTrailerCents: 0, truckId, trailerId,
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

  /** Coûts d'un véhicule au gazole d'un jour (mis en mémoire). Erreur : fiche coûts absente, ou contrat terminé avant ce jour. */
  async vehicleCostOn(kind: 'truck' | 'trailer', id: string, year: number, day: string): Promise<{ cost: VehicleCost; code: string } | { error: string }> {
    const pack = await this.pack(year);
    if (!pack) return { error: 'paramètres de prix de revient manquants' };
    const vehicle = kind === 'truck' ? await this.truck(id) : await this.trailer(id);
    if (!vehicle) return { error: kind === 'truck' ? 'camion introuvable' : 'remorque introuvable' };
    const gap = sheetGap(vehicle.costSheet, day, `${kind === 'truck' ? 'camion' : 'remorque'} ${vehicle.code}`);
    if (gap || !vehicle.costSheet) return { error: gap! };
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
    const mode = mission.returnMode;
    const ratePpm = (await this.pack(year))!.settings.emptyKmRatePpm;
    const trip = missionTrip({
      km, days, tollsCents: tolls, returnMode: mode, returnLoadedKm: mission.returnLoadedKm, ckMc, ccCentsPerDay: employer.perDayCents, cjCentsPerDay, emptyKmRatePpm: ratePpm,
    });
    return {
      status: 'OK',
      reason: daysKnown === null ? 'jours non renseignés : 1 jour compté' : null,
      basis: actual ? 'REEL' : 'PREVU',
      km, returnMode: mode, returnKm: trip.emptyKm, returnRatePpm: mode === 'TAUX_MOYEN' ? ratePpm : null, totalKm: trip.total.km, days, tollsCents: tolls,
      costCents: trip.total.totalCents,
      // L'entretien estimé suit les km réellement comptés (retour compris), comme le CK dont il fait partie
      maintenanceTruckCents: mulDiv(trip.total.km * truck.cost.ck.maintenanceMc, 1, MC_PER_CENT),
      maintenanceTrailerCents: trailer ? mulDiv(trip.total.km * trailer.cost.ck.maintenanceMc, 1, MC_PER_CENT) : 0,
      truckId, trailerId,
    };
  }

  /** Coût d'un jour d'immobilisation d'un camion (terme CJ seul : loyer, assurance, taxes, parking, structure). */
  async idleDayCents(truckId: string, year: number, day: string): Promise<{ perDayCents: number; code: string } | { error: string }> {
    const found = await this.vehicleCostOn('truck', truckId, year, day);
    return 'error' in found ? found : { perDayCents: found.cost.cj.perDayCents, code: found.code };
  }
}
