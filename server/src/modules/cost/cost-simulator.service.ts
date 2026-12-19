import { ConflictException, Injectable } from '@nestjs/common';
import { CostFuelService } from './cost-fuel.service';
import { fleetAt, fleetBase } from './cost-fleet';
import { CostOverviewService } from './cost-overview.service';
import { CostSettingsService } from './cost-settings.service';
import { SimulateDto } from './cost.dto';
import { PPM, computeTrip, fuelNetPrice, mulDiv } from './engine';

/**
 * Simulateur « et si » : recalcule le coût au km et celui d'un trajet type avec un gazole plus ou moins cher,
 * des salaires revalorisés et un autre taux de km à vide. Avec le MÊME moteur que les écrans, et sans rien enregistrer.
 */
@Injectable()
export class CostSimulatorService {
  constructor(
    private readonly settings: CostSettingsService,
    private readonly fuel: CostFuelService,
    private readonly overview: CostOverviewService,
  ) {}

  async simulate(dto: SimulateDto) {
    const pack = await this.settings.packOrNull();
    if (!pack) throw new ConflictException('Aucun paramètre de prix de revient : renseignez-les dans Paramètres.');
    const { settings } = pack;
    let reference;
    try {
      reference = await this.fuel.reference(settings);
    } catch {
      throw new ConflictException('Aucun prix du gazole connu : actualisez-le ou saisissez-le dans Paramètres.');
    }
    const data = await this.overview.loadFleet();

    const trip = { km: dto.tripKm ?? 470, days: dto.tripDays ?? 1, tollsCents: dto.tripTollsCents ?? 0 };
    const run = (fuelPct: number, salaryPct: number, emptyKmRatePpm: number) => {
      // Le curseur agit sur le prix à la pompe ; la TVA, la remise et la TICPE s'appliquent ensuite comme d'habitude
      const ttcMc = mulDiv(reference.ttcMc, 100 + fuelPct, 100);
      const net = fuelNetPrice({
        ttcMc,
        vatRecoverable: settings.fuelVatRecoverable,
        vatRatePpm: settings.fuelVatRatePpm,
        cardDiscountPpm: settings.fuelCardDiscountPpm,
        ticpeRefundCentsPerHl: settings.ticpeRefundCentsPerHl,
      });
      const base = fleetBase(pack, data, salaryPct);
      const fleet = fleetAt(pack, data, base, net.netMc);
      const { fullPerKmMc, fullPerDayCents } = fleet.global;
      const { ckMc, cjCentsPerDay } = fleet.typical;
      const result =
        ckMc === null || cjCentsPerDay === null
          ? null
          : computeTrip({
              mode: 'TAUX_MOYEN', outKm: trip.km, outDays: trip.days, tollsCents: trip.tollsCents,
              ckMc, ccCentsPerDay: base.ccAvg, cjCentsPerDay, emptyKmRatePpm,
            });
      return {
        fuelTtcMc: ttcMc,
        fuelNetMc: net.netMc,
        driverCentsPerDay: base.ccAvg,
        fullPerDayCents,
        /** Par km parcouru (en charge et à vide). */
        perKmMc: fullPerKmMc,
        /** Par km en charge : les km à vide sont payés par les km chargés. */
        perLoadedKmMc: fullPerKmMc === null ? null : mulDiv(fullPerKmMc, PPM, PPM - emptyKmRatePpm),
        trip: result && {
          totalCents: result.total.totalCents,
          km: result.total.km,
          emptyKm: result.emptyKm,
          ckCents: result.total.ckCents,
          ccCents: result.total.ccCents,
          cjCents: result.total.cjCents,
          tollsCents: result.total.tollsCents,
          breakEvenPerLoadedKmMc: result.breakEvenPerLoadedKmMc,
        },
      };
    };

    return {
      trucks: fleetAt(pack, data, fleetBase(pack, data), reference.net.netMc).global.trucks,
      inputs: { fuelPct: dto.fuelPct ?? 0, salaryPct: dto.salaryPct ?? 0, emptyKmPct: dto.emptyKmPct ?? Math.round(settings.emptyKmRatePpm / 10_000), ...trip },
      baseline: run(0, 0, settings.emptyKmRatePpm),
      scenario: run(dto.fuelPct ?? 0, dto.salaryPct ?? 0, dto.emptyKmPct === undefined ? settings.emptyKmRatePpm : dto.emptyKmPct * 10_000),
    };
  }
}
