// Données de départ du module « Prix de revient » : taux 2026 (tous « à vérifier ») et fiches FICTIVES
// pour 2 camions, 2 remorques et 2 conducteurs de démonstration.
//
// Séparé de seed.ts et sans danger sur une base existante : uniquement des upsert avec `update: {}`,
// donc rien de ce qui a été modifié depuis n'est écrasé, et on peut le relancer à volonté.
//   npm run seed:cost   (./demarrer.sh l'appelle après seed.ts)
import { CostBase, CostTravelCode, Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const YEAR = 2026;
const SOURCE = 'relevé 17/12/2026';
const pct = (value: number) => Math.round(value * 10_000); // 13 -> 130 000 (millionièmes)
const eur = (value: number) => Math.round(value * 100); // 12,5 -> 1 250 (centimes)

const SETTINGS = {
  year: YEAR,
  workedDays: 220,
  annualHours: 1607,
  pmssMonthlyCents: eur(4005),
  structureCostCents: eur(36_000), // fictif : bureau, logiciel, comptable...
  emptyKmRatePpm: pct(15),
  marginAlertPpm: pct(5),
  fuelMode: 'LIVE' as const,
  fuelZone: '38,69',
  manualFuelPriceTtcMc: 174_500, // 1,745 €/L : prix de repli (fictif) tant qu'aucun prix n'est relevé
  fuelVatRecoverable: true,
  fuelVatRatePpm: pct(20),
  ticpeRefundCentsPerHl: 1525, // valeur indicative : À VÉRIFIER avec l'expert-comptable
  fuelCardDiscountPpm: 0,
  source: SOURCE,
  toVerify: true,
};

// [code, libellé, taux %, assiette, plafond (millièmes de PMSS), seulement si brut > PMSS, taux du conducteur]
type Rule = [string, string, number, CostBase, number?, boolean?, boolean?];
const CONTRIBUTIONS: Rule[] = [
  ['MALADIE', 'Maladie, maternité, invalidité, décès', 13, 'TOTAL'],
  ['VIEILLESSE_PLAFONNEE', 'Vieillesse plafonnée', 8.55, 'PLAFONNEE_PMSS'],
  ['VIEILLESSE_DEPLAFONNEE', 'Vieillesse déplafonnée', 2.11, 'TOTAL'],
  ['ALLOCATIONS_FAMILIALES', 'Allocations familiales', 5.25, 'TOTAL'],
  ['AT_MP', 'Accidents du travail / maladies professionnelles (taux de la fiche conducteur)', 0, 'TOTAL', undefined, false, true],
  ['FNAL', 'FNAL (moins de 50 salariés)', 0.1, 'PLAFONNEE_PMSS'],
  ['CSA', 'Contribution solidarité autonomie', 0.3, 'TOTAL'],
  ['CHOMAGE', 'Assurance chômage', 4, 'TOTAL', 4000],
  ['AGS', 'AGS', 0.25, 'TOTAL', 4000],
  ['AGIRC_ARRCO_T1', 'Agirc-Arrco tranche 1', 4.72, 'TRANCHE_1'],
  ['AGIRC_ARRCO_T2', 'Agirc-Arrco tranche 2', 12.95, 'TRANCHE_2'],
  ['CEG_T1', 'CEG tranche 1', 1.29, 'TRANCHE_1'],
  ['CEG_T2', 'CEG tranche 2', 1.62, 'TRANCHE_2'],
  ['CET', 'CET (si brut au-dessus du PMSS)', 0.21, 'TRANCHES_1_2', undefined, true],
  ['FORMATION', 'Formation professionnelle (moins de 11 salariés ; 1 % au-delà)', 0.55, 'TOTAL'],
  ['TAXE_APPRENTISSAGE', 'Taxe d’apprentissage', 0.68, 'TOTAL'],
];

const TRAVEL_RATES: [CostTravelCode, string, number][] = [
  ['REPAS', 'Repas', 16.36],
  ['CASSE_CROUTE', 'Casse-croûte', 8.87],
  ['DECOUCHER', 'Découcher', 35.95],
  ['GRAND_DEPLACEMENT', 'Grand déplacement (journée complète)', 68.67],
];

// ---------- Fiches fictives ----------
type Sheet = Prisma.VehicleCostSheetUncheckedCreateInput;
const note = 'Données fictives de démonstration';
const TRUCKS: Record<string, Omit<Sheet, 'truckId' | 'trailerId'>> = {
  'T-4521': {
    holding: 'LOA', monthlyRentCents: eur(2380), rentMonths: 60, rentEndDate: new Date('2029-06-30'),
    insuranceAnnualCents: eur(6900), taxesAnnualCents: eur(850), parkingAnnualCents: eur(1200),
    consumptionDeciL: 315, annualKm: 110_000, tyreSetCents: eur(3200), tyreLifeKm: 120_000, maintenancePerKmMc: 9_000, note,
  },
  'T-3310': {
    holding: 'ACHAT', purchasePriceCents: eur(118_000), residualValueCents: eur(35_000), amortizationYears: 6,
    insuranceAnnualCents: eur(6400), taxesAnnualCents: eur(850), parkingAnnualCents: eur(1200),
    consumptionDeciL: 320, annualKm: 105_000, tyreSetCents: eur(3100), tyreLifeKm: 115_000, maintenanceAnnualCents: eur(11_000), note,
  },
};
const TRAILERS: Record<string, Omit<Sheet, 'truckId' | 'trailerId'>> = {
  'R-1180': {
    holding: 'ACHAT', purchasePriceCents: eur(36_000), residualValueCents: eur(9000), amortizationYears: 8,
    insuranceAnnualCents: eur(900), taxesAnnualCents: eur(600),
    annualKm: 110_000, tyreSetCents: eur(1800), tyreLifeKm: 150_000, maintenanceAnnualCents: eur(2400), note,
  },
  'R-1145': {
    holding: 'LLD', monthlyRentCents: eur(1150), rentMonths: 60, rentEndDate: new Date('2028-11-30'),
    insuranceAnnualCents: eur(1400), taxesAnnualCents: eur(600),
    annualKm: 100_000, tyreSetCents: eur(2000), tyreLifeKm: 140_000, maintenanceAnnualCents: eur(4500), note,
  },
};
const DRIVERS: Record<string, Prisma.DriverCostSheetUncheckedCreateInput> = {
  'm.martin@convoi.example': {
    driverId: "", baseMonthlyCents: eur(2380), overtimeMonthlyCents: eur(220), benefitsAnnualCents: eur(600),
    travelMeals: 110, travelNights: 25, atmpRatePpm: pct(2.8), note,
  },
  's.roche@convoi.example': {
    driverId: "", baseMonthlyCents: eur(2650), overtimeMonthlyCents: eur(180), seniorityBonusAnnualCents: eur(480),
    benefitsAnnualCents: eur(600), travelMeals: 120, travelSnacks: 20, travelNights: 30, atmpRatePpm: pct(2.8), note,
  },
};

async function main() {
  const count = async () => [
    await prisma.costYearSettings.count(), await prisma.costContribution.count(), await prisma.costTravelRate.count(),
    await prisma.vehicleCostSheet.count(), await prisma.driverCostSheet.count(),
  ];
  const before = await count();

  if (!(await prisma.costYearSettings.findUnique({ where: { year: YEAR } }))) {
    await prisma.costYearSettings.create({ data: SETTINGS });
  }
  for (const [order, [code, label, rate, base, ceiling, onlyAbovePmss, driverRate]] of CONTRIBUTIONS.entries()) {
    await prisma.costContribution.upsert({
      where: { year_code: { year: YEAR, code } },
      update: {},
      create: {
        year: YEAR, code, label, ratePpm: pct(rate), base, ceilingPmssMilli: ceiling ?? null,
        onlyAbovePmss: onlyAbovePmss ?? false, useDriverAtmpRate: driverRate ?? false, sortOrder: order, source: SOURCE, toVerify: true,
      },
    });
  }
  for (const [code, label, amount] of TRAVEL_RATES) {
    await prisma.costTravelRate.upsert({
      where: { year_code: { year: YEAR, code } },
      update: {},
      create: { year: YEAR, code, label, amountCents: eur(amount), source: `barème CCN transport routier (IDCC 16), ${SOURCE}`, toVerify: true },
    });
  }

  const sheetFor = async (kind: 'truck' | 'trailer', code: string, data: Omit<Sheet, 'truckId' | 'trailerId'>) => {
    const vehicle = kind === 'truck' ? await prisma.truck.findUnique({ where: { code } }) : await prisma.trailer.findUnique({ where: { code } });
    if (!vehicle) return console.log(`Fiche coûts ignorée : ${code} n'existe pas.`);
    const where = kind === 'truck' ? { truckId: vehicle.id } : { trailerId: vehicle.id };
    await prisma.vehicleCostSheet.upsert({ where, update: {}, create: { ...data, ...where } });
  };
  for (const [code, data] of Object.entries(TRUCKS)) await sheetFor('truck', code, data);
  for (const [code, data] of Object.entries(TRAILERS)) await sheetFor('trailer', code, data);

  for (const [email, data] of Object.entries(DRIVERS)) {
    const user = await prisma.user.findUnique({ where: { email }, include: { driver: true } });
    if (!user?.driver) {
      console.log(`Fiche coût employeur ignorée : ${email} n'existe pas.`);
      continue;
    }
    await prisma.driverCostSheet.upsert({ where: { driverId: user.driver.id }, update: {}, create: { ...data, driverId: user.driver.id } });
  }

  const [settings, contributions, travelRates, vehicles, drivers] = (await count()).map((n, i) => n - before[i]);
  console.log(
    `Prix de revient ${YEAR} prêt (créé : ${settings} paramètre, ${contributions} cotisations, ${travelRates} tarifs, ` +
      `${vehicles} fiches véhicule, ${drivers} fiches conducteur). Taux « à vérifier » avec l'expert-comptable.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
