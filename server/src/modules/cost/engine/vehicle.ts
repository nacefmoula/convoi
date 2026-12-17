// Coûts d'un véhicule : CK (terme kilométrique, par km) et CJ (terme journalier, par jour).
import { MC_PER_CENT, mulDiv } from './money';

export type Holding = 'LOA' | 'LLD' | 'ACHAT';

export interface VehicleCostInput {
  holding: Holding;
  monthlyRentCents: number;
  purchasePriceCents?: number | null;
  amortizationYears?: number | null;
  residualValueCents?: number | null;
  insuranceAnnualCents: number;
  taxesAnnualCents: number;
  parkingAnnualCents: number;
  /** Frais de structure annuels ramenés à ce véhicule (un tracteur ; zéro pour une remorque). */
  structureShareAnnualCents: number;
  /** Consommation en dixièmes de litre aux 100 km (33,0 L = 330). Vide pour une remorque. */
  consumptionDeciL?: number | null;
  /** Prix de revient du litre, en Mc. */
  fuelNetMc: number;
  annualKm?: number | null;
  tyreSetCents?: number | null;
  tyreLifeKm?: number | null;
  maintenanceAnnualCents?: number | null;
  /** Coût d'entretien au km en Mc ; prioritaire sur le budget annuel. */
  maintenancePerKmMc?: number | null;
  workedDays: number;
}

export interface VehicleCost {
  /** Terme kilométrique, en Mc par km. */
  ck: { fuelMc: number; tyresMc: number; maintenanceMc: number; totalMc: number };
  cj: {
    holdingAnnualCents: number;
    insuranceAnnualCents: number;
    taxesAnnualCents: number;
    parkingAnnualCents: number;
    structureAnnualCents: number;
    totalAnnualCents: number;
    perDayCents: number;
  };
  warnings: string[];
}

export function holdingAnnualCents(input: VehicleCostInput, warnings: string[] = []): number {
  if (input.holding !== 'ACHAT') return input.monthlyRentCents * 12;
  const years = input.amortizationYears ?? 0;
  if (!input.purchasePriceCents || years < 1) {
    warnings.push('Achat : prix et durée d’amortissement à renseigner.');
    return 0;
  }
  return mulDiv(Math.max(0, input.purchasePriceCents - (input.residualValueCents ?? 0)), 1, years);
}

export function vehicleCost(input: VehicleCostInput): VehicleCost {
  if (!Number.isInteger(input.workedDays) || input.workedDays < 1) throw new RangeError('jours travaillés : au moins 1');
  const warnings: string[] = [];

  // CK : litres au km x prix du litre ; pneus ; entretien
  const fuelMc = input.consumptionDeciL ? mulDiv(input.consumptionDeciL, input.fuelNetMc, 1000) : 0;
  let tyresMc = 0;
  if (input.tyreSetCents) {
    if (input.tyreLifeKm && input.tyreLifeKm > 0) tyresMc = mulDiv(input.tyreSetCents * MC_PER_CENT, 1, input.tyreLifeKm);
    else warnings.push('Pneus : durée de vie (km) à renseigner.');
  }
  let maintenanceMc = 0;
  if (input.maintenancePerKmMc !== null && input.maintenancePerKmMc !== undefined) maintenanceMc = input.maintenancePerKmMc;
  else if (input.maintenanceAnnualCents) {
    if (input.annualKm && input.annualKm > 0) maintenanceMc = mulDiv(input.maintenanceAnnualCents * MC_PER_CENT, 1, input.annualKm);
    else warnings.push('Entretien : km annuels prévus à renseigner pour ramener le budget au km.');
  }

  // CJ : tout ce qui coûte même à l'arrêt, ramené au jour travaillé
  const holding = holdingAnnualCents(input, warnings);
  const totalAnnualCents =
    holding + input.insuranceAnnualCents + input.taxesAnnualCents + input.parkingAnnualCents + input.structureShareAnnualCents;
  return {
    ck: { fuelMc, tyresMc, maintenanceMc, totalMc: fuelMc + tyresMc + maintenanceMc },
    cj: {
      holdingAnnualCents: holding,
      insuranceAnnualCents: input.insuranceAnnualCents,
      taxesAnnualCents: input.taxesAnnualCents,
      parkingAnnualCents: input.parkingAnnualCents,
      structureAnnualCents: input.structureShareAnnualCents,
      totalAnnualCents,
      perDayCents: mulDiv(totalAnnualCents, 1, input.workedDays),
    },
    warnings,
  };
}

/** Quote-part annuelle des frais de structure pour un camion actif (au moins un camion). */
export const structureShareCents = (structureCostCents: number, activeTrucks: number) =>
  mulDiv(structureCostCents, 1, Math.max(1, activeTrucks));
