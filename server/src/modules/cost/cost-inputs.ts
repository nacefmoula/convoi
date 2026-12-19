// Passage des lignes de la base aux entrées du moteur (le moteur ne connaît pas Prisma).
import { CostContribution, CostTravelRate, CostYearSettings, DriverCostSheet, VehicleCostSheet } from '@prisma/client';
import { EmployerCostInput, TravelCode, VehicleCostInput } from './engine';

export function vehicleInput(
  sheet: VehicleCostSheet,
  settings: CostYearSettings,
  fuelNetMc: number,
  structureShareAnnualCents: number,
): VehicleCostInput {
  return {
    holding: sheet.holding,
    monthlyRentCents: sheet.monthlyRentCents,
    purchasePriceCents: sheet.purchasePriceCents,
    amortizationYears: sheet.amortizationYears,
    residualValueCents: sheet.residualValueCents,
    insuranceAnnualCents: sheet.insuranceAnnualCents,
    taxesAnnualCents: sheet.taxesAnnualCents,
    parkingAnnualCents: sheet.parkingAnnualCents,
    structureShareAnnualCents,
    consumptionDeciL: sheet.consumptionDeciL,
    fuelNetMc,
    annualKm: sheet.annualKm,
    tyreSetCents: sheet.tyreSetCents,
    tyreLifeKm: sheet.tyreLifeKm,
    maintenanceAnnualCents: sheet.maintenanceAnnualCents,
    maintenancePerKmMc: sheet.maintenancePerKmMc,
    workedDays: settings.workedDays,
  };
}

const TRAVEL_CODES: TravelCode[] = ['REPAS', 'CASSE_CROUTE', 'DECOUCHER', 'GRAND_DEPLACEMENT'];

export function driverInput(
  sheet: DriverCostSheet,
  settings: CostYearSettings,
  contributions: CostContribution[],
  travelRates: CostTravelRate[],
): EmployerCostInput {
  const rate = (code: TravelCode) => travelRates.find((r) => r.code === code)?.amountCents ?? 0;
  return {
    baseMonthlyCents: sheet.baseMonthlyCents,
    overtimeMonthlyCents: sheet.overtimeMonthlyCents,
    seniorityBonusAnnualCents: sheet.seniorityBonusAnnualCents,
    thirteenthMonthAnnualCents: sheet.thirteenthMonthAnnualCents,
    otherBonusesAnnualCents: sheet.otherBonusesAnnualCents,
    benefitsAnnualCents: sheet.benefitsAnnualCents,
    travelDirectAnnualCents: sheet.travelDirectAnnualCents,
    travelCounts: { REPAS: sheet.travelMeals, CASSE_CROUTE: sheet.travelSnacks, DECOUCHER: sheet.travelNights, GRAND_DEPLACEMENT: sheet.travelGrandDeplacement },
    travelRatesCents: Object.fromEntries(TRAVEL_CODES.map((code) => [code, rate(code)])) as Record<TravelCode, number>,
    atmpRatePpm: sheet.atmpRatePpm,
    reductionsAnnualCents: sheet.reductionsAnnualCents,
    pmssMonthlyCents: settings.pmssMonthlyCents,
    workedDays: settings.workedDays,
    annualHours: settings.annualHours,
    rules: contributions.map((c) => ({
      code: c.code,
      label: c.label,
      ratePpm: c.ratePpm,
      base: c.base,
      ceilingPmssMilli: c.ceilingPmssMilli,
      onlyAbovePmss: c.onlyAbovePmss,
      useDriverAtmpRate: c.useDriverAtmpRate,
    })),
  };
}
