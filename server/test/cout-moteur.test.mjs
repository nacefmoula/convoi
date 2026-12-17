// Moteur de prix de revient : fonctions pures, sans base ni API.
// Les valeurs attendues ont été calculées à part (fractions exactes), pas avec le moteur lui-même.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  computeTrip,
  employerCost,
  fuelNetPrice,
  mulDiv,
  structureShareCents,
  vehicleCost,
} from '../dist/modules/cost/engine/index.js';

// Taux 2026 du seed (millionièmes) ; PMSS 4 005 €/mois
const PMSS = 400_500;
const rule = (code, pct, base = 'TOTAL', extra = {}) => ({ code, label: code, ratePpm: Math.round(pct * 10_000), base, ...extra });
const RULES = [
  rule('MALADIE', 13),
  rule('VIEILLESSE_PLAFONNEE', 8.55, 'PLAFONNEE_PMSS'),
  rule('VIEILLESSE_DEPLAFONNEE', 2.11),
  rule('ALLOCATIONS_FAMILIALES', 5.25),
  { code: 'AT_MP', label: 'AT/MP', ratePpm: 0, base: 'TOTAL', useDriverAtmpRate: true },
  rule('FNAL', 0.1, 'PLAFONNEE_PMSS'),
  rule('CSA', 0.3),
  rule('CHOMAGE', 4, 'TOTAL', { ceilingPmssMilli: 4000 }),
  rule('AGS', 0.25, 'TOTAL', { ceilingPmssMilli: 4000 }),
  rule('AGIRC_ARRCO_T1', 4.72, 'TRANCHE_1'),
  rule('AGIRC_ARRCO_T2', 12.95, 'TRANCHE_2'),
  rule('CEG_T1', 1.29, 'TRANCHE_1'),
  rule('CEG_T2', 1.62, 'TRANCHE_2'),
  rule('CET', 0.21, 'TRANCHES_1_2', { onlyAbovePmss: true }),
  rule('FORMATION', 0.55),
  rule('TAXE_APPRENTISSAGE', 0.68),
];

const driver = (overrides = {}) => ({
  baseMonthlyCents: 250_000,
  overtimeMonthlyCents: 0,
  seniorityBonusAnnualCents: 0,
  thirteenthMonthAnnualCents: 0,
  otherBonusesAnnualCents: 0,
  benefitsAnnualCents: 0,
  travelDirectAnnualCents: null,
  travelCounts: { REPAS: 100, CASSE_CROUTE: 0, DECOUCHER: 20, GRAND_DEPLACEMENT: 0 },
  travelRatesCents: { REPAS: 1636, CASSE_CROUTE: 887, DECOUCHER: 3595, GRAND_DEPLACEMENT: 6867 },
  atmpRatePpm: 23_000, // 2,30 %
  reductionsAnnualCents: 0,
  pmssMonthlyCents: PMSS,
  workedDays: 220,
  annualHours: 1607,
  rules: RULES,
  ...overrides,
});
const monthly = (cost) => Object.fromEntries(cost.lines.map((l) => [l.code, l.monthlyCents]));

describe('arrondi', () => {
  test('au plus proche, 0,5 vers le haut, calcul exact', () => {
    assert.equal(mulDiv(5, 1, 2), 3);
    assert.equal(mulDiv(7, 1, 3), 2);
    assert.equal(mulDiv(-5, 1, 2), -3);
    assert.equal(mulDiv(0, 5, 3), 0);
    assert.equal(mulDiv(3_000_000_000, 130_000, 1_000_000), 390_000_000, 'pas de perte au-delà de 32 bits');
    assert.throws(() => mulDiv(1, 1, 0), RangeError);
    assert.throws(() => mulDiv(1.5, 1, 2), RangeError, 'jamais de centime fractionnaire en entrée');
  });
});

describe('coût employeur', () => {
  test('conducteur à 2 500 € brut par mois : chaque ligne, puis le coût annuel et par jour', () => {
    const cost = employerCost(driver());
    assert.deepEqual(monthly(cost), {
      MALADIE: 32_500,
      VIEILLESSE_PLAFONNEE: 21_375,
      VIEILLESSE_DEPLAFONNEE: 5_275,
      ALLOCATIONS_FAMILIALES: 13_125,
      AT_MP: 5_750, // taux de la fiche conducteur, pas celui de la table
      FNAL: 250,
      CSA: 750,
      CHOMAGE: 10_000,
      AGS: 625,
      AGIRC_ARRCO_T1: 11_800,
      AGIRC_ARRCO_T2: 0, // sous le plafond : pas de tranche 2
      CEG_T1: 3_225,
      CEG_T2: 0,
      CET: 0, // brut sous le PMSS : pas de CET
      FORMATION: 1_375,
      TAXE_APPRENTISSAGE: 1_700,
    });
    assert.equal(cost.grossAnnualCents, 3_000_000);
    assert.equal(cost.contributionsMonthlyCents, 107_750);
    assert.equal(cost.contributionsAnnualCents, 1_293_000); // 12 930,00 €
    assert.equal(cost.travelAnnualCents, 235_500); // 100 repas x 16,36 + 20 découchers x 35,95
    assert.equal(cost.employerCostAnnualCents, 4_528_500); // 45 285,00 €
    assert.equal(cost.costPerDayCents, 20_584); // 205,84 € par jour sur 220 jours
    assert.equal(cost.costPerHourCents, 2_818);
    assert.equal(cost.netChargeRatePpm, 431_000); // 43,1 % du brut
    assert.deepEqual(cost.warnings, []);
    assert.equal(cost.lines.find((l) => l.code === 'VIEILLESSE_PLAFONNEE').annualCents, 21_375 * 12);
  });

  test('brut au-dessus du PMSS : tranche 2 et CET', () => {
    const cost = employerCost(driver({ baseMonthlyCents: 500_000 })); // 5 000 €
    const m = monthly(cost);
    assert.equal(m.VIEILLESSE_PLAFONNEE, 34_243, 'plafonnée : 4 005 € x 8,55 %, pas 5 000 €');
    assert.equal(m.VIEILLESSE_DEPLAFONNEE, 10_550);
    assert.equal(m.AGIRC_ARRCO_T1, 18_904);
    assert.equal(m.AGIRC_ARRCO_T2, 12_885); // (5 000 - 4 005) x 12,95 %
    assert.equal(m.CEG_T1, 5_166);
    assert.equal(m.CEG_T2, 1_612);
    assert.equal(m.CET, 1_050); // 0,21 % de tout le brut
    assert.equal(m.FNAL, 401);
    assert.equal(cost.contributionsMonthlyCents, 216_461);
  });

  test('plafond PMSS dépassé : chômage et AGS plafonnés à 4 PMSS, tranche 2 à 8 PMSS', () => {
    const high = monthly(employerCost(driver({ baseMonthlyCents: 2_000_000 }))); // 20 000 €
    assert.equal(high.CHOMAGE, 64_080); // 4 x 4 005 € x 4 %, pas 20 000 € x 4 %
    assert.equal(high.AGS, 4_005);
    assert.equal(high.AGIRC_ARRCO_T2, 207_135);
    assert.equal(high.VIEILLESSE_PLAFONNEE, 34_243);
    const veryHigh = monthly(employerCost(driver({ baseMonthlyCents: 4_000_000 }))); // 40 000 € > 8 PMSS
    assert.equal(veryHigh.AGIRC_ARRCO_T2, 363_053); // tranche 2 bornée à 8 PMSS
    assert.equal(veryHigh.CET, 6_728); // CET sur 8 PMSS au plus
    assert.equal(veryHigh.CHOMAGE, 64_080);
  });

  test('pile au PMSS : pas de CET ; un centime de plus : CET', () => {
    assert.equal(monthly(employerCost(driver({ baseMonthlyCents: PMSS }))).CET, 0);
    assert.equal(monthly(employerCost(driver({ baseMonthlyCents: PMSS + 1 }))).CET, 841);
  });

  test('13e mois : brut lissé sur 12 mois, arrondi au centime ligne par ligne', () => {
    const cost = employerCost(driver({ thirteenthMonthAnnualCents: 250_000, travelCounts: { REPAS: 0, CASSE_CROUTE: 0, DECOUCHER: 0, GRAND_DEPLACEMENT: 0 } }));
    assert.equal(cost.grossAnnualCents, 3_250_000);
    assert.equal(cost.grossMonthlyCents, 270_833);
    assert.equal(monthly(cost).VIEILLESSE_PLAFONNEE, 23_156);
    assert.equal(monthly(cost).MALADIE, 35_208);
    assert.equal(cost.contributionsAnnualCents, 1_400_748);
    assert.equal(cost.employerCostAnnualCents, 4_650_748);
  });

  test('avantages, déplacements saisis, réductions', () => {
    const cost = employerCost(driver({ benefitsAnnualCents: 60_000, travelDirectAnnualCents: 100_000, reductionsAnnualCents: 200_000 }));
    assert.equal(cost.travelAnnualCents, 100_000, 'la saisie directe remplace le barème');
    assert.equal(cost.employerCostAnnualCents, 3_000_000 + 1_293_000 - 200_000 + 60_000 + 100_000);
    const capped = employerCost(driver({ reductionsAnnualCents: 5_000_000 }));
    assert.equal(capped.reductionsAnnualCents, capped.contributionsAnnualCents, 'jamais plus que les cotisations');
    assert.equal(capped.warnings.length, 1);
  });

  test('cas limites : brut nul, aucune règle, données invalides', () => {
    const none = employerCost(driver({ baseMonthlyCents: 0, travelCounts: { REPAS: 0, CASSE_CROUTE: 0, DECOUCHER: 0, GRAND_DEPLACEMENT: 0 } }));
    assert.equal(none.employerCostAnnualCents, 0);
    assert.equal(none.netChargeRatePpm, 0);
    assert.equal(employerCost(driver({ rules: [] })).warnings.length, 1);
    assert.equal(employerCost(driver({ atmpRatePpm: 0 })).warnings.length, 1, 'AT/MP à 0 % signalé');
    assert.throws(() => employerCost(driver({ workedDays: 0 })), RangeError);
    assert.throws(() => employerCost(driver({ baseMonthlyCents: -1 })), RangeError);
    assert.throws(() => employerCost(driver({ baseMonthlyCents: 2500.5 })), RangeError);
    assert.throws(() => employerCost(driver({ atmpRatePpm: 2_000_000 })), RangeError);
  });
});

describe('carburant', () => {
  const base = { ttcMc: 174_500, vatRecoverable: true, vatRatePpm: 200_000, cardDiscountPpm: 20_000, ticpeRefundCentsPerHl: 1500 };
  test('TTC, hors TVA, remise de carte, remboursement de TICPE', () => {
    assert.deepEqual(fuelNetPrice(base), { ttcMc: 174_500, htMc: 145_417, discountMc: 2_908, ticpeRefundMc: 15_000, netMc: 127_509 });
  });
  test('TVA non récupérable, sans remise ni remboursement, et jamais négatif', () => {
    assert.equal(fuelNetPrice({ ...base, vatRecoverable: false, cardDiscountPpm: 0, ticpeRefundCentsPerHl: 0 }).netMc, 174_500);
    assert.equal(fuelNetPrice({ ...base, ticpeRefundCentsPerHl: 99_999 }).netMc, 0);
    assert.throws(() => fuelNetPrice({ ...base, ttcMc: -1 }), RangeError);
  });
});

// Un ensemble tracteur + remorque, calculé à la main
const TRUCK = {
  holding: 'LOA',
  monthlyRentCents: 245_000,
  insuranceAnnualCents: 680_000,
  taxesAnnualCents: 90_000,
  parkingAnnualCents: 120_000,
  structureShareAnnualCents: structureShareCents(2_400_000, 2), // 24 000 € sur 2 camions
  consumptionDeciL: 315,
  fuelNetMc: 127_509,
  tyreSetCents: 320_000,
  tyreLifeKm: 120_000,
  maintenancePerKmMc: 9_000,
  workedDays: 220,
};
const TRAILER = {
  holding: 'ACHAT',
  monthlyRentCents: 0,
  purchasePriceCents: 3_800_000,
  residualValueCents: 800_000,
  amortizationYears: 8,
  insuranceAnnualCents: 90_000,
  taxesAnnualCents: 60_000,
  parkingAnnualCents: 0,
  structureShareAnnualCents: 0,
  fuelNetMc: 127_509,
  tyreSetCents: 180_000,
  tyreLifeKm: 150_000,
  maintenanceAnnualCents: 240_000,
  annualKm: 110_000,
  workedDays: 220,
};

describe('coûts véhicule (CK et CJ)', () => {
  test('tracteur en LOA', () => {
    const truck = vehicleCost(TRUCK);
    assert.deepEqual(truck.ck, { fuelMc: 40_165, tyresMc: 2_667, maintenanceMc: 9_000, totalMc: 51_832 }); // 0,5183 €/km
    assert.equal(truck.cj.holdingAnnualCents, 2_940_000);
    assert.equal(truck.cj.structureAnnualCents, 1_200_000);
    assert.equal(truck.cj.totalAnnualCents, 5_030_000);
    assert.equal(truck.cj.perDayCents, 22_864);
    assert.deepEqual(truck.warnings, []);
  });
  test('remorque achetée : amortissement et entretien ramené au km', () => {
    const trailer = vehicleCost(TRAILER);
    assert.equal(trailer.cj.holdingAnnualCents, 375_000); // (38 000 - 8 000) / 8 ans
    assert.equal(trailer.cj.perDayCents, 2_386);
    assert.deepEqual(trailer.ck, { fuelMc: 0, tyresMc: 1_200, maintenanceMc: 2_182, totalMc: 3_382 });
  });
  test('données manquantes : zéro et avertissement, jamais d’erreur', () => {
    const empty = vehicleCost({ ...TRAILER, purchasePriceCents: null, tyreLifeKm: null, annualKm: null });
    assert.equal(empty.cj.holdingAnnualCents, 0);
    assert.equal(empty.ck.totalMc, 0);
    assert.equal(empty.warnings.length, 3);
    assert.equal(structureShareCents(2_400_000, 0), 2_400_000, 'aucun camion actif : tout sur un');
    assert.throws(() => vehicleCost({ ...TRUCK, workedDays: 0 }), RangeError);
  });
});

describe('trajet Villefranche-sur-Saône → Paris, 470 km', () => {
  const ckMc = 51_832 + 3_382; // tracteur + remorque : 0,5521 €/km
  const base = {
    outKm: 470,
    outDays: 1,
    returnDays: 1,
    tollsCents: 6_240,
    ckMc,
    ccCentsPerDay: 20_584, // conducteur à 2 500 € brut (test ci-dessus)
    cjCentsPerDay: 22_864 + 2_386,
    emptyKmRatePpm: 150_000,
    marginAlertPpm: 50_000,
  };
  const sum = (p) => p.ckCents + p.ccCents + p.cjCents + p.tollsCents + p.feesCents;

  test('aller seul : le même chiffre dans les trois modes', () => {
    for (const mode of ['VIDE', 'CHARGE', 'TAUX_MOYEN']) {
      const trip = computeTrip({ ...base, mode });
      assert.equal(trip.outbound.totalCents, 78_025, mode); // 780,25 €
      assert.equal(trip.outbound.ckCents, 25_951);
    }
  });

  test('retour à vide : tout le retour dans le prix de l’aller', () => {
    const trip = computeTrip({ ...base, mode: 'VIDE' });
    assert.deepEqual(
      [trip.total.km, trip.total.days, trip.total.ckCents, trip.total.ccCents, trip.total.cjCents, trip.total.tollsCents],
      [940, 2, 51_901, 41_168, 50_500, 12_480],
    );
    assert.equal(trip.total.totalCents, 156_049); // 1 560,49 €
    assert.equal(sum(trip.total), trip.total.totalCents);
    assert.equal(trip.emptyKm, 470);
    assert.equal(trip.otherMissionCents, null);
    assert.equal(trip.costPerKmMc, 166_010); // 1,66 € par km parcouru
    assert.equal(trip.breakEvenPerLoadedKmMc, 332_019); // 3,32 € par km en charge
  });

  test('retour chargé, autre mission de même longueur : moitié-moitié', () => {
    const trip = computeTrip({ ...base, mode: 'CHARGE' });
    assert.equal(trip.fullRoundTrip.totalCents, 156_049);
    assert.equal(trip.total.totalCents, 78_025);
    assert.equal(trip.otherMissionCents, 78_024, 'le partage ne perd ni ne crée un centime');
    assert.equal(trip.total.totalCents + trip.otherMissionCents, trip.fullRoundTrip.totalCents);
    assert.equal(sum(trip.total), trip.total.totalCents);
  });

  test('retour chargé, au prorata des km (470 contre 300)', () => {
    const trip = computeTrip({ ...base, mode: 'CHARGE', share: { basis: 'KM', otherKm: 300 } });
    assert.deepEqual(
      [trip.total.ckCents, trip.total.ccCents, trip.total.cjCents, trip.total.tollsCents],
      [31_680, 25_129, 30_825, 7_618],
    );
    assert.equal(trip.total.totalCents, 95_252);
    assert.equal(trip.otherMissionCents, 60_797);
    assert.equal(trip.total.km, 574);
  });

  test('retour chargé, au prorata des jours', () => {
    const trip = computeTrip({ ...base, mode: 'CHARGE', outDays: 2, returnDays: 1, share: { basis: 'DAYS', otherDays: 2 } });
    assert.equal(trip.total.totalCents + trip.otherMissionCents, trip.fullRoundTrip.totalCents);
    assert.ok(Math.abs(trip.total.totalCents - trip.fullRoundTrip.totalCents / 2) <= 5, 'à peu près la moitié (2 jours contre 2)');
  });

  test('taux moyen : 15 % de km à vide au lieu du retour réel', () => {
    const trip = computeTrip({ ...base, mode: 'TAUX_MOYEN' });
    assert.equal(trip.emptyKm, 83); // 470 x 15 % / 85 %
    assert.equal(trip.total.km, 553);
    assert.equal(trip.total.ckCents, 30_533);
    assert.equal(trip.total.days, 1, 'pas de jour de retour');
    assert.equal(trip.total.tollsCents, 6_240);
    assert.equal(trip.total.totalCents, 82_607);
    assert.equal(trip.breakEvenPerLoadedKmMc, 175_760);
  });

  test('prix, marge et alertes', () => {
    const at = (priceCents) => computeTrip({ ...base, mode: 'VIDE', priceCents });
    const ok = at(180_000);
    assert.deepEqual([ok.marginCents, ok.marginPercent, ok.marginLevel], [23_951, 13.31, 'OK']);
    const low = at(160_000);
    assert.deepEqual([low.marginCents, low.marginPercent, low.marginLevel], [3_951, 2.47, 'LOW']);
    const loss = at(150_000);
    assert.deepEqual([loss.marginCents, loss.marginPercent, loss.marginLevel], [-6_049, -4.03, 'NEGATIVE']);
    assert.equal(at(156_049).marginLevel, 'LOW', 'marge nulle : sous le seuil, pas négative');
    assert.equal(at(0).marginPercent, null);
    const none = computeTrip({ ...base, mode: 'VIDE' });
    assert.deepEqual([none.priceCents, none.marginCents, none.marginLevel], [null, null, null]);
  });

  test('frais spécifiques comptés une seule fois ; 0 km ; retour différent', () => {
    const fees = computeTrip({ ...base, mode: 'VIDE', extraFeesCents: 4_000 });
    assert.equal(fees.total.totalCents, 156_049 + 4_000);
    assert.equal(fees.outbound.totalCents, 78_025 + 4_000);

    const zero = computeTrip({ ...base, mode: 'VIDE', outKm: 0, returnKm: 0, tollsCents: 0 });
    assert.equal(zero.total.ckCents, 0);
    assert.equal(zero.total.totalCents, 2 * (20_584 + 22_864 + 2_386));
    assert.equal(zero.costPerKmMc, null);
    assert.equal(zero.breakEvenPerLoadedKmMc, null);
    assert.equal(zero.warnings.length, 1);
    assert.equal(computeTrip({ ...base, mode: 'TAUX_MOYEN', outKm: 0 }).emptyKm, 0);

    const other = computeTrip({ ...base, mode: 'VIDE', returnKm: 520, returnTollsCents: 7_000, returnDays: 2 });
    assert.equal(other.total.km, 990);
    assert.equal(other.total.days, 3);
    assert.equal(other.total.tollsCents, 13_240);
  });

  test('entrées invalides', () => {
    assert.throws(() => computeTrip({ ...base, mode: 'VIDE', outKm: -1 }), RangeError);
    assert.throws(() => computeTrip({ ...base, mode: 'VIDE', outKm: 470.5 }), RangeError);
    assert.throws(() => computeTrip({ ...base, mode: 'TAUX_MOYEN', emptyKmRatePpm: 1_000_000 }), RangeError);
    assert.throws(() => computeTrip({ ...base, mode: 'VIDE', tollsCents: -1 }), RangeError);
    const noKey = computeTrip({ ...base, mode: 'CHARGE', outKm: 0, outDays: 0, returnKm: 0, returnDays: 0, tollsCents: 0 });
    assert.equal(noKey.total.totalCents, 0, 'pas de division par zéro sans clé de répartition');
    assert.equal(noKey.warnings.length, 2);
  });
});
