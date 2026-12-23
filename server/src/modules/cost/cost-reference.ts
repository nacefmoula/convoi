import { CostBase, CostTravelCode, Prisma, PrismaClient } from '@prisma/client';

/**
 * Taux publics 2026 du prix de revient (cotisations patronales, barème des frais de route), relevés le 17/12/2026 et tous « à vérifier »
 * avec l'expert-comptable. Repris par le premier démarrage en production et par les données de démonstration : rien ici n'est propre à une entreprise.
 */
export const COST_YEAR = 2026;
const SOURCE = 'relevé 17/12/2026';
export const pct = (value: number) => Math.round(value * 10_000); // 13 -> 130 000 (millionièmes)
export const eur = (value: number) => Math.round(value * 100); // 12,5 -> 1 250 (centimes)

const SETTINGS = {
  year: COST_YEAR,
  workedDays: 220,
  annualHours: 1607,
  pmssMonthlyCents: eur(4005),
  emptyKmRatePpm: pct(15),
  marginAlertPpm: pct(5),
  fuelMode: 'LIVE' as const,
  fuelZone: '38,69',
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

/** N'ajoute que ce qui manque : ce qui a été modifié depuis n'est jamais écrasé. */
export async function addCostReference(prisma: PrismaClient | Prisma.TransactionClient, extra: Partial<Prisma.CostYearSettingsUncheckedCreateInput> = {}) {
  await prisma.costYearSettings.upsert({ where: { year: COST_YEAR }, update: {}, create: { ...SETTINGS, ...extra } });
  for (const [order, [code, label, rate, base, ceiling, onlyAbovePmss, driverRate]] of CONTRIBUTIONS.entries()) {
    await prisma.costContribution.upsert({
      where: { year_code: { year: COST_YEAR, code } },
      update: {},
      create: {
        year: COST_YEAR, code, label, ratePpm: pct(rate), base, ceilingPmssMilli: ceiling ?? null,
        onlyAbovePmss: onlyAbovePmss ?? false, useDriverAtmpRate: driverRate ?? false, sortOrder: order, source: SOURCE, toVerify: true,
      },
    });
  }
  for (const [code, label, amount] of TRAVEL_RATES) {
    await prisma.costTravelRate.upsert({
      where: { year_code: { year: COST_YEAR, code } },
      update: {},
      create: { year: COST_YEAR, code, label, amountCents: eur(amount), source: `barème CCN transport routier (IDCC 16), ${SOURCE}`, toVerify: true },
    });
  }
}
