import type { MarginLevel } from '../types';

/**
 * Réponses de l'API « prix de revient ». Argent en centimes entiers, taux en millionièmes (13 % = 130 000),
 * coûts au km et prix au litre en « Mc » : millièmes de centime (1 € = 100 000 Mc).
 */
export type Base = 'TOTAL' | 'PLAFONNEE_PMSS' | 'TRANCHE_1' | 'TRANCHE_2' | 'TRANCHES_1_2';
export type Holding = 'LOA' | 'LLD' | 'ACHAT';
export type ReturnMode = 'VIDE' | 'CHARGE' | 'TAUX_MOYEN';
export type TravelCode = 'REPAS' | 'CASSE_CROUTE' | 'DECOUCHER' | 'GRAND_DEPLACEMENT';

export interface CostSettings {
  year: number;
  workedDays: number;
  annualHours: number;
  pmssMonthlyCents: number;
  structureCostCents: number;
  emptyKmRatePpm: number;
  marginAlertPpm: number;
  fuelMode: 'LIVE' | 'MANUAL';
  fuelZone: string;
  manualFuelPriceTtcMc: number | null;
  fuelVatRecoverable: boolean;
  fuelVatRatePpm: number;
  ticpeRefundCentsPerHl: number;
  fuelCardDiscountPpm: number;
  source: string | null;
  toVerify: boolean;
}

export interface Contribution {
  id: string;
  year: number;
  code: string;
  label: string;
  ratePpm: number;
  base: Base;
  ceilingPmssMilli: number | null;
  onlyAbovePmss: boolean;
  useDriverAtmpRate: boolean;
  sortOrder: number;
  source: string | null;
  toVerify: boolean;
}

export interface TravelRate {
  id: string;
  year: number;
  code: TravelCode;
  label: string;
  amountCents: number;
  source: string | null;
  toVerify: boolean;
}

export interface YearPack {
  disclaimer: string;
  settings: CostSettings;
  contributions: Contribution[];
  travelRates: TravelRate[];
}

export interface FuelNet {
  ttcMc: number;
  htMc: number;
  discountMc: number;
  ticpeRefundMc: number;
  netMc: number;
}
export interface Fuel {
  ttcMc: number;
  source: 'OVERRIDE' | 'LIVE' | 'MANUAL' | 'DEMO';
  day: string | null;
  ageDays: number | null;
  zone: string | null;
  stationCount: number | null;
  net: FuelNet;
}
export interface FuelRow {
  id: string;
  day: string;
  zone: string;
  priceTtcMc: number;
  stationCount: number;
  source: 'LIVE' | 'MANUAL' | 'DEMO';
}
export interface FuelOverview {
  zone: string | null;
  mode: 'LIVE' | 'MANUAL' | null;
  current: Fuel | null;
  national: FuelRow | null;
  history: FuelRow[];
  /** Dernière tentative de relevé depuis le démarrage de l'API ; `null` si aucune. */
  lastRefresh: { at: string; ok: boolean; error: string | null; manual: boolean } | null;
}
export interface FuelRefreshResult {
  ok: boolean;
  results: { zone: string; ok: boolean; priceTtcMc: number | null; stationCount: number | null; error: string | null }[];
  fuel: FuelOverview;
}

export interface VehicleSheet {
  id: string;
  /** false : contrat de location restitué, la fiche est gardée mais ne compte plus dans les calculs. */
  active?: boolean;
  holding: Holding;
  monthlyRentCents: number;
  rentMonths: number | null;
  rentEndDate: string | null;
  purchasePriceCents: number | null;
  amortizationYears: number | null;
  residualValueCents: number | null;
  insuranceAnnualCents: number;
  taxesAnnualCents: number;
  parkingAnnualCents: number;
  consumptionDeciL: number | null;
  annualKm: number | null;
  tyreSetCents: number | null;
  tyreLifeKm: number | null;
  maintenanceAnnualCents: number | null;
  maintenancePerKmMc: number | null;
  note: string | null;
  toVerify: boolean;
}

export interface VehicleCosts {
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
export interface VehicleCostView {
  sheet: VehicleSheet | null;
  year: number | null;
  fuel: Fuel | null;
  costs: VehicleCosts | null;
  warnings: string[];
}

export interface DriverSheet {
  id: string;
  baseMonthlyCents: number;
  overtimeMonthlyCents: number;
  seniorityBonusAnnualCents: number;
  thirteenthMonthAnnualCents: number;
  otherBonusesAnnualCents: number;
  benefitsAnnualCents: number;
  travelMeals: number;
  travelSnacks: number;
  travelNights: number;
  travelGrandDeplacement: number;
  travelDirectAnnualCents: number | null;
  atmpRatePpm: number;
  reductionsAnnualCents: number;
  note: string | null;
}
export interface ContributionLine {
  code: string;
  label: string;
  ratePpm: number;
  baseMonthlyCents: number;
  monthlyCents: number;
  annualCents: number;
}
export interface EmployerCost {
  grossAnnualCents: number;
  grossMonthlyCents: number;
  lines: ContributionLine[];
  contributionsMonthlyCents: number;
  contributionsAnnualCents: number;
  reductionsAnnualCents: number;
  benefitsAnnualCents: number;
  travelAnnualCents: number;
  employerCostAnnualCents: number;
  costPerDayCents: number;
  costPerHourCents: number;
  netChargeRatePpm: number;
  warnings: string[];
}
export interface DriverCostView {
  sheet: DriverSheet | null;
  year: number | null;
  employer: EmployerCost | null;
  toVerify: boolean;
  warnings: string[];
}

export interface CostParts {
  km: number;
  days: number;
  ckCents: number;
  ccCents: number;
  cjCents: number;
  tollsCents: number;
  feesCents: number;
  totalCents: number;
}
export interface Trip {
  mode: ReturnMode;
  outbound: CostParts;
  fullRoundTrip: CostParts;
  total: CostParts;
  otherMissionCents: number | null;
  emptyKm: number;
  costPerKmMc: number | null;
  breakEvenPerLoadedKmMc: number | null;
  priceCents: number | null;
  marginCents: number | null;
  marginPercent: number | null;
  marginLevel: 'NEGATIVE' | 'LOW' | 'OK' | null;
  warnings: string[];
}
export interface TripComputation {
  disclaimer: string;
  settingsYear: number;
  toVerify: boolean;
  fuel: Fuel;
  rates: { ckMc: number; cjCentsPerDay: number; ccCentsPerDay: number };
  truck: { id: string; code: string };
  trailer: { id: string; code: string } | null;
  driver: { id: string; name: string; reductionsMissing: boolean };
  trip: Trip;
  warnings: string[];
}

/** Corps envoyé pour un calcul de trajet (mêmes noms que l'API). */
export interface TripInput {
  year?: number;
  label?: string;
  origin: string;
  destination: string;
  truckId: string;
  trailerId?: string;
  driverId: string;
  returnMode: ReturnMode;
  outKm: number;
  /** Origine des km de l'aller : itinéraire (estimation) ou saisie. */
  outKmSource?: 'ROUTE' | 'MANUAL';
  returnKm?: number;
  outDays?: number;
  returnDays?: number;
  tollsCents?: number;
  returnTollsCents?: number;
  extraFeesCents?: number;
  shareBasis?: 'KM' | 'DAYS';
  otherKm?: number;
  otherDays?: number;
  priceCents?: number;
  fuelPriceTtcMc?: number;
}

export interface CalculationRow {
  id: string;
  label: string | null;
  origin: string;
  destination: string;
  returnMode: ReturnMode;
  settingsYear: number;
  totalCostCents: number;
  priceCents: number | null;
  marginCents: number | null;
  fuelPriceTtcMc: number;
  fuelPriceDay: string | null;
  createdAt: string;
}
export interface Calculation extends CalculationRow {
  input: TripInput;
  result: TripComputation;
}

export interface VehicleRow {
  id: string;
  code: string;
  plate: string;
  label: string;
  status: string;
  hasSheet: boolean;
  ck: VehicleCosts['ck'] | null;
  cj: VehicleCosts['cj'] | null;
  toVerify: boolean;
  warnings: string[];
}
export interface DriverRow {
  id: string;
  name: string;
  hasSheet: boolean;
  reductionsMissing: boolean;
  employerCostAnnualCents: number | null;
  costPerDayCents: number | null;
}
/** Postes d'un jour de travail, en centimes ; les péages s'ajoutent au prix de revient du jour. */
export interface Breakdown {
  fuelCents: number;
  driverCents: number;
  vehicleCents: number;
  structureCents: number;
  tollsCents: number;
}
export interface DashboardTruck {
  id: string;
  code: string;
  plate: string;
  label: string;
  status: string;
  hasSheet: boolean;
  ckMc: number | null;
  cjCentsPerDay: number | null;
  annualKm: number | null;
  fullPerDayCents: number | null;
  fullPerKmMc: number | null;
  breakdown: Breakdown | null;
}
/** Un jour de la courbe du gazole : prix TTC de la zone et de la France, et prix de revient au km de la flotte à ce prix. */
export interface FuelSeriesPoint {
  day: string;
  zoneTtcMc: number | null;
  nationalTtcMc: number | null;
  stationCount: number | null;
  /** Prix de démonstration (seed), pas un relevé réel. */
  demo: boolean;
  fuelNetMc: number | null;
  fullPerKmMc: number | null;
}
export interface Overview {
  disclaimer: string;
  configured: boolean;
  year?: number;
  settings?: CostSettings;
  toVerify?: boolean;
  fuel?: Fuel | null;
  trucks?: VehicleRow[];
  trailers?: VehicleRow[];
  drivers?: DriverRow[];
  dashboard?: {
    global: { trucks: number; fullPerDayCents: number | null; fullPerKmMc: number | null; ccCentsPerDay: number; trailerCjCentsPerDay: number };
    trucks: DashboardTruck[];
    months: { month: string; calculations: number; plannedPerKmMc: number | null; realPerKmMc: number | null; fuelTtcMc: number | null }[];
    fuelSeries: FuelSeriesPoint[];
    /** Valeurs de départ du simulateur « et si ». */
    simulator: { tripKm: number; tripDays: number; tripTollsCents: number; emptyKmPct: number; tollsKnown: boolean };
  };
}

export interface ClientMargin {
  clientId: string;
  name: string;
  quotes: number;
  lines: number;
  revenueCents: number;
  costCents: number;
  marginCents: number;
  marginPercent: number | null;
  level: MarginLevel;
}
export interface MarginsView {
  alertPpm: number;
  statuses: string[];
  total: { revenueCents: number; costCents: number; marginCents: number; marginPercent: number | null; level: MarginLevel; clients: number; quotes: number };
  clients: ClientMargin[];
}

/** Réponse du simulateur : la situation actuelle et le scénario, calculés par le même moteur. */
export interface SimulationScenario {
  fuelTtcMc: number;
  fuelNetMc: number;
  driverCentsPerDay: number;
  fullPerDayCents: number | null;
  perKmMc: number | null;
  perLoadedKmMc: number | null;
  trip: { totalCents: number; km: number; emptyKm: number; ckCents: number; ccCents: number; cjCents: number; tollsCents: number; breakEvenPerLoadedKmMc: number | null } | null;
}
export interface Simulation {
  trucks: number;
  inputs: { fuelPct: number; salaryPct: number; emptyKmPct: number; tripKm: number; tripDays: number; tripTollsCents: number };
  baseline: SimulationScenario;
  scenario: SimulationScenario;
}
