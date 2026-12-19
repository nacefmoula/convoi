// Coût employeur d'un conducteur : cotisations patronales ligne par ligne (comme une fiche de paie),
// puis coût annuel et coût par jour. Fonctions pures, centimes entiers.
import { PPM, assertCents, assertRate, mulDiv, mulPpm } from './money';

export type ContributionBase = 'TOTAL' | 'PLAFONNEE_PMSS' | 'TRANCHE_1' | 'TRANCHE_2' | 'TRANCHES_1_2';
export type TravelCode = 'REPAS' | 'CASSE_CROUTE' | 'DECOUCHER' | 'GRAND_DEPLACEMENT';

export interface ContributionRule {
  code: string;
  label: string;
  ratePpm: number;
  base: ContributionBase;
  /** Plafond en millièmes de PMSS (4 PMSS = 4000). Vide : plafond de l'assiette (1 PMSS plafonnée, 8 PMSS pour T2). */
  ceilingPmssMilli?: number | null;
  /** Ne s'applique que si le brut mensuel dépasse le PMSS (CET). */
  onlyAbovePmss?: boolean;
  /** Le taux est celui de la fiche du conducteur (AT/MP). */
  useDriverAtmpRate?: boolean;
}

export interface EmployerCostInput {
  baseMonthlyCents: number;
  overtimeMonthlyCents: number;
  seniorityBonusAnnualCents: number;
  thirteenthMonthAnnualCents: number;
  otherBonusesAnnualCents: number;
  benefitsAnnualCents: number;
  /** Frais de déplacement : saisie directe, sinon nombres annuels x barème. */
  travelDirectAnnualCents?: number | null;
  travelCounts: Record<TravelCode, number>;
  travelRatesCents: Record<TravelCode, number>;
  atmpRatePpm: number;
  /** Réduction générale des cotisations, saisie à partir du bulletin (pas de calcul automatique). */
  reductionsAnnualCents: number;
  pmssMonthlyCents: number;
  workedDays: number;
  annualHours: number;
  rules: ContributionRule[];
}

export interface ContributionLine {
  code: string;
  label: string;
  ratePpm: number;
  /** Assiette du mois, en centimes. */
  baseMonthlyCents: number;
  monthlyCents: number;
  annualCents: number;
}

export interface EmployerCost {
  grossAnnualCents: number;
  /** Brut mensuel lissé (brut annuel / 12), sur lequel sont calculées les cotisations. */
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
  /** Cotisations nettes des réductions / brut, en millionièmes. */
  netChargeRatePpm: number;
  warnings: string[];
}

const TRANCHE_2_CEILING_MILLI = 8000;
const pmssFraction = (pmssMonthlyCents: number, milli: number) => mulDiv(pmssMonthlyCents, milli, 1000);

/** Assiette mensuelle d'une cotisation, en centimes. */
export function contributionBase(rule: ContributionRule, grossMonthlyCents: number, pmssMonthlyCents: number): number {
  if (rule.onlyAbovePmss && grossMonthlyCents <= pmssMonthlyCents) return 0;
  const ceiling = (defaultMilli: number | null) => {
    const milli = rule.ceilingPmssMilli ?? defaultMilli;
    return milli === null ? Infinity : pmssFraction(pmssMonthlyCents, milli);
  };
  switch (rule.base) {
    case 'TOTAL':
      return Math.min(grossMonthlyCents, ceiling(null));
    case 'PLAFONNEE_PMSS':
      return Math.min(grossMonthlyCents, ceiling(1000));
    case 'TRANCHE_1':
      return Math.min(grossMonthlyCents, pmssMonthlyCents);
    case 'TRANCHE_2':
      return Math.max(0, Math.min(grossMonthlyCents, ceiling(TRANCHE_2_CEILING_MILLI)) - pmssMonthlyCents);
    case 'TRANCHES_1_2':
      return Math.min(grossMonthlyCents, ceiling(TRANCHE_2_CEILING_MILLI));
  }
}

export function travelAnnualCents(input: Pick<EmployerCostInput, 'travelDirectAnnualCents' | 'travelCounts' | 'travelRatesCents'>): number {
  if (input.travelDirectAnnualCents !== null && input.travelDirectAnnualCents !== undefined) return input.travelDirectAnnualCents;
  return (Object.keys(input.travelCounts) as TravelCode[]).reduce(
    (total, code) => total + input.travelCounts[code] * (input.travelRatesCents[code] ?? 0),
    0,
  );
}

export function employerCost(input: EmployerCostInput): EmployerCost {
  const amounts: [string, number][] = [
    ['brut mensuel', input.baseMonthlyCents],
    ['heures supplémentaires', input.overtimeMonthlyCents],
    ['prime d’ancienneté', input.seniorityBonusAnnualCents],
    ['13e mois', input.thirteenthMonthAnnualCents],
    ['autres primes', input.otherBonusesAnnualCents],
    ['avantages', input.benefitsAnnualCents],
    ['réductions', input.reductionsAnnualCents],
    ['plafond mensuel de la Sécurité sociale', input.pmssMonthlyCents],
  ];
  for (const [name, value] of amounts) assertCents(value, name);
  assertRate(input.atmpRatePpm, 'taux AT/MP');
  if (!Number.isInteger(input.workedDays) || input.workedDays < 1) throw new RangeError('jours travaillés : au moins 1');
  if (!Number.isInteger(input.annualHours) || input.annualHours < 1) throw new RangeError('heures annuelles : au moins 1');
  if (input.pmssMonthlyCents < 1) throw new RangeError('PMSS : au moins 1 centime');

  const warnings: string[] = [];
  const grossAnnualCents =
    (input.baseMonthlyCents + input.overtimeMonthlyCents) * 12 +
    input.seniorityBonusAnnualCents +
    input.thirteenthMonthAnnualCents +
    input.otherBonusesAnnualCents;
  const grossMonthlyCents = mulDiv(grossAnnualCents, 1, 12);

  // Chaque ligne est arrondie au centime sur le mois, puis multipliée par 12 : c'est ce que fait une fiche de paie.
  const lines = input.rules.map<ContributionLine>((rule) => {
    const ratePpm = rule.useDriverAtmpRate ? input.atmpRatePpm : rule.ratePpm;
    assertRate(ratePpm, rule.label);
    const baseMonthlyCents = contributionBase(rule, grossMonthlyCents, input.pmssMonthlyCents);
    const monthlyCents = mulPpm(baseMonthlyCents, ratePpm);
    return { code: rule.code, label: rule.label, ratePpm, baseMonthlyCents, monthlyCents, annualCents: monthlyCents * 12 };
  });
  if (input.rules.length === 0) warnings.push('Aucune cotisation patronale paramétrée pour cette année.');
  if (input.atmpRatePpm === 0 && input.rules.some((r) => r.useDriverAtmpRate)) {
    warnings.push('Taux AT/MP à 0 % : à renseigner sur la fiche du conducteur.');
  }

  const contributionsMonthlyCents = lines.reduce((sum, line) => sum + line.monthlyCents, 0);
  const contributionsAnnualCents = contributionsMonthlyCents * 12;
  let reductionsAnnualCents = input.reductionsAnnualCents;
  if (reductionsAnnualCents > contributionsAnnualCents) {
    warnings.push('Les réductions dépassent les cotisations : elles sont limitées au montant des cotisations.');
    reductionsAnnualCents = contributionsAnnualCents;
  }
  const travel = travelAnnualCents(input);
  assertCents(travel, 'frais de déplacement');

  const employerCostAnnualCents = grossAnnualCents + contributionsAnnualCents - reductionsAnnualCents + input.benefitsAnnualCents + travel;
  return {
    grossAnnualCents,
    grossMonthlyCents,
    lines,
    contributionsMonthlyCents,
    contributionsAnnualCents,
    reductionsAnnualCents,
    benefitsAnnualCents: input.benefitsAnnualCents,
    travelAnnualCents: travel,
    employerCostAnnualCents,
    costPerDayCents: mulDiv(employerCostAnnualCents, 1, input.workedDays),
    costPerHourCents: mulDiv(employerCostAnnualCents, 1, input.annualHours),
    netChargeRatePpm: grossAnnualCents === 0 ? 0 : mulDiv(contributionsAnnualCents - reductionsAnnualCents, PPM, grossAnnualCents),
    warnings,
  };
}
