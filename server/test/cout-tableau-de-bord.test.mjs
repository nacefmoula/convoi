// Prix de revient : tableau de bord (répartition, courbe du gazole, marge par client) et simulateur « et si ».
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { fleetAt, fleetBase, withSalaryRaise } from '../dist/modules/cost/cost-fleet.js';
import { tollsPerKm } from '../dist/modules/cost/cost-overview.service.js';
import { api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

// ---------- Calcul pur de la flotte : chiffres exacts, sans base de données ----------
const settings = {
  workedDays: 220, annualHours: 1607, pmssMonthlyCents: 400_500, structureCostCents: 2_200_000,
  fuelVatRecoverable: true, fuelVatRatePpm: 200_000, ticpeRefundCentsPerHl: 0, fuelCardDiscountPpm: 0, emptyKmRatePpm: 150_000,
};
const truckSheet = (extra = {}) => ({
  holding: 'LOA', monthlyRentCents: 200_000, purchasePriceCents: null, amortizationYears: null, residualValueCents: null,
  insuranceAnnualCents: 0, taxesAnnualCents: 0, parkingAnnualCents: 0, consumptionDeciL: 300, annualKm: 110_000,
  tyreSetCents: null, tyreLifeKm: null, maintenanceAnnualCents: null, maintenancePerKmMc: 2_000, ...extra,
});
const driverSheet = {
  baseMonthlyCents: 250_000, overtimeMonthlyCents: 0, seniorityBonusAnnualCents: 120_000, thirteenthMonthAnnualCents: 250_000, otherBonusesAnnualCents: 0,
  benefitsAnnualCents: 100_000, travelMeals: 0, travelSnacks: 0, travelNights: 0, travelGrandDeplacement: 0, travelDirectAnnualCents: 0,
  atmpRatePpm: 0, reductionsAnnualCents: 0,
};
const pack = { settings, contributions: [], travelRates: [] };
const data = {
  trucks: [
    { id: 't1', code: 'T-1', plate: 'AA-001-AA', brand: 'Volvo', model: 'FH', status: 'AVAILABLE', costSheet: truckSheet() },
    { id: 't2', code: 'T-2', plate: 'AA-002-AA', brand: 'Scania', model: 'R', status: 'AVAILABLE', costSheet: null },
  ],
  trailers: [],
  drivers: [{ id: 'd1', costSheet: driverSheet, user: { firstName: 'Marc', lastName: 'Martin' } }],
};
const ttcToNet = (ttcMc) => Math.round((ttcMc * 1_000_000) / 1_200_000); // TVA 20 % récupérable, sans remise ni TICPE

describe('flotte : répartition du prix de revient (calcul pur)', () => {
  const base = fleetBase(pack, data);
  const at = (ttcMc, tolls = 0) => fleetAt(pack, data, base, ttcToNet(ttcMc), tolls);

  test('chaque poste est chiffré par jour, et la somme retombe exactement sur le prix de revient du jour', () => {
    // Gazole 1,20 € TTC = 1,00 € HT ; 30 L/100 km → 0,30 €/km ; 110 000 km sur 220 jours = 500 km par jour
    const { dashboard, global } = at(120_000, 500); // péages moyens : 500 Mc par km (0,005 €/km)
    const truck = dashboard[0];
    const b = truck.breakdown;
    assert.equal(b.fuelCents, 15_000, '500 km x 0,30 €');
    // Conducteur : (3 000 000 + 120 000 + 250 000 + 100 000) / 220 jours
    assert.equal(b.driverCents, Math.round(3_470_000 / 220));
    assert.equal(b.structureCents, 5_000, '22 000 € / 2 camions / 220 jours');
    assert.equal(b.tollsCents, 250, 'péages au km x km du jour');
    // Véhicule : le reste (loyer, entretien au km), jamais négatif
    assert.ok(b.vehicleCents > 0);
    assert.equal(b.fuelCents + b.driverCents + b.vehicleCents + b.structureCents, truck.fullPerDayCents, 'sans les péages, la somme = le prix de revient du jour');
    // Le camion sans fiche n'a ni coût ni répartition ; l'ensemble ne compte que le camion chiffré
    assert.deepEqual([dashboard[1].breakdown, dashboard[1].fullPerKmMc], [null, null]);
    assert.equal(global.trucks, 1);
    assert.deepEqual(global.breakdown, b);
  });

  test('seul le carburant bouge avec le prix du litre', () => {
    const cheap = at(120_000).dashboard[0];
    const dear = at(150_000).dashboard[0];
    assert.ok(dear.breakdown.fuelCents > cheap.breakdown.fuelCents);
    assert.equal(dear.breakdown.driverCents, cheap.breakdown.driverCents);
    assert.equal(dear.breakdown.vehicleCents, cheap.breakdown.vehicleCents);
    assert.equal(dear.breakdown.structureCents, cheap.breakdown.structureCents);
    // +0,30 € TTC = +0,25 € HT par litre, 30 L/100 km : +0,075 €/km = +7 500 Mc/km
    assert.ok(Math.abs(dear.fullPerKmMc - cheap.fullPerKmMc - 7_500) <= 2);
  });

  test('revalorisation des salaires : seuls les salaires montent, pas les avantages', () => {
    const raised = withSalaryRaise(driverSheet, 10);
    assert.deepEqual([raised.baseMonthlyCents, raised.seniorityBonusAnnualCents, raised.thirteenthMonthAnnualCents], [275_000, 132_000, 275_000]);
    assert.equal(raised.benefitsAnnualCents, driverSheet.benefitsAnnualCents);
    assert.equal(withSalaryRaise(driverSheet, 0), driverSheet);
    const driverBefore = base.ccAvg;
    const driverAfter = fleetBase(pack, data, 10).ccAvg;
    // (3 300 000 + 132 000 + 275 000 - 250 000 ... ) calculé à la main : 3 000 000 -> 3 300 000 ; 120 000 -> 132 000 ; 250 000 -> 275 000
    assert.equal(driverBefore, Math.round(3_470_000 / 220));
    assert.equal(driverAfter, Math.round((3_300_000 + 132_000 + 275_000 + 100_000) / 220));
  });

  test('péages moyens au km : total des péages / total des km des trajets calculés', () => {
    assert.equal(tollsPerKm([]), 0);
    assert.equal(tollsPerKm([{ result: {} }, { result: { trip: { total: { km: 0, tollsCents: 500 } } } }]), 0);
    const calcs = [
      { result: { trip: { total: { km: 940, tollsCents: 8_000 } } } },
      { result: { trip: { total: { km: 60, tollsCents: 0 } } } },
    ];
    assert.equal(tollsPerKm(calcs), 8_000, '80 € pour 1 000 km = 0,08 €/km = 8 000 Mc/km');
  });
});

// ---------- Cohérence des grandeurs au km (mêmes profils que les camions de démonstration du seed) ----------
describe('coût kilométrique, coût complet au km et carburant : cohérence', () => {
  // Trois camions aux profils variés : location, achat, autre consommation et autres km annuels
  const sheets = [
    truckSheet({ consumptionDeciL: 308, annualKm: 120_000, monthlyRentCents: 265_000, maintenancePerKmMc: 7_500 }),
    truckSheet({ holding: 'ACHAT', monthlyRentCents: null, purchasePriceCents: 13_200_000, residualValueCents: 4_800_000, amortizationYears: 7, consumptionDeciL: 326, annualKm: 95_000, maintenancePerKmMc: null, maintenanceAnnualCents: 950_000 }),
    truckSheet({ consumptionDeciL: 312, annualKm: 130_000, monthlyRentCents: 221_000, maintenancePerKmMc: 11_000 }),
  ];
  const fleet = {
    trucks: sheets.map((costSheet, i) => ({ id: `c${i}`, code: `C-${i}`, plate: `ZZ-00${i}-ZZ`, brand: 'X', model: 'Y', status: 'AVAILABLE', costSheet })),
    trailers: [],
    drivers: data.drivers,
  };
  const NET_MC = 148_366; // gazole à 1,4837 €/L net, comme sur la démo
  const result = fleetAt(pack, fleet, fleetBase(pack, fleet), NET_MC, 0);

  test('par camion : coût complet au km >= CK >= carburant au km, et les ordres de grandeur sont réalistes (pas d’erreur d’unité)', () => {
    for (const [i, truck] of result.dashboard.entries()) {
      const fuelPerKmMc = Math.round((sheets[i].consumptionDeciL * NET_MC) / 1000); // L/100 km x prix net du litre
      assert.ok(truck.fullPerKmMc > truck.ckMc, `${truck.code} : coût complet (${truck.fullPerKmMc}) > CK (${truck.ckMc}), il y a en plus le conducteur et le véhicule`);
      assert.ok(truck.ckMc > fuelPerKmMc, `${truck.code} : CK (${truck.ckMc}) > carburant seul (${fuelPerKmMc}), il y a en plus les pneus ou l’entretien`);
      // Unités : 1 € = 100 000 Mc. Carburant ~0,45 €/km, CK ~0,5-0,8 €/km, coût complet ~1-2 €/km pour un 44 t
      assert.ok(fuelPerKmMc > 35_000 && fuelPerKmMc < 60_000, `carburant ${fuelPerKmMc / 100_000} €/km`);
      assert.ok(truck.ckMc > 45_000 && truck.ckMc < 90_000, `CK ${truck.ckMc / 100_000} €/km`);
      assert.ok(truck.fullPerKmMc > 100_000 && truck.fullPerKmMc < 250_000, `coût complet ${truck.fullPerKmMc / 100_000} €/km`);
    }
  });

  test('la moyenne de la flotte est comprise entre le camion le moins cher et le plus cher', () => {
    const perKm = result.dashboard.map((t) => t.fullPerKmMc);
    assert.equal(result.global.trucks, 3);
    assert.ok(result.global.fullPerKmMc >= Math.min(...perKm) && result.global.fullPerKmMc <= Math.max(...perKm));
    assert.ok(Math.min(...perKm) < Math.max(...perKm), 'profils réellement différents');
    assert.equal(result.global.fullPerKmMc, Math.round(perKm.reduce((a, b) => a + b, 0) / perKm.length), 'moyenne simple des camions chiffrés');
  });
});

// ---------- API ----------
describe('tableau de bord prix de revient : API', () => {
  const TAG = `TB${run}`;
  const ZONE = '38,69';
  const TEST_YEAR = 2001; // créée seulement si aucun paramètre n'existe
  let tokens, truck, driver, createdYear, clients;
  const priceRows = [];
  const calcIds = [];

  const calculation = async (label, totalCostCents) => {
    const row = await prisma.costCalculation.create({
      data: {
        label, origin: `${TAG}-DEPART`, destination: `${TAG}-ARRIVEE`, returnMode: 'VIDE', settingsYear: 2026,
        fuelPriceTtcMc: 174_500, fuelPriceNetMc: 130_170, totalCostCents, input: {},
        result: { trip: { total: { km: 940, tollsCents: 9_400 } } },
      },
    });
    calcIds.push(row.id);
    return row;
  };
  const clean = async () => {
    await prisma.quote.deleteMany({ where: { client: { name: { startsWith: `Client ${TAG}` } } } });
    await prisma.costCalculation.deleteMany({ where: { origin: `${TAG}-DEPART` } });
    await prisma.client.deleteMany({ where: { name: { startsWith: `Client ${TAG}` } } });
    await prisma.fuelPrice.deleteMany({ where: { id: { in: priceRows } } });
    // Jamais de filtre « indéfini » : il effacerait toutes les fiches
    if (truck) await prisma.vehicleCostSheet.deleteMany({ where: { truckId: truck.id } });
    if (driver) await prisma.driverCostSheet.deleteMany({ where: { driverId: driver.id } });
    if (createdYear) {
      await prisma.costContribution.deleteMany({ where: { year: createdYear } });
      await prisma.costYearSettings.deleteMany({ where: { year: createdYear } });
    }
  };

  before(async () => {
    await startApi();
    tokens = {
      admin: (await login('admin@convoi.example')).accessToken,
      compta: (await login('compta@convoi.example')).accessToken,
      exploitation: (await login('exploitation@convoi.example')).accessToken,
      rh: (await login('rh@convoi.example')).accessToken,
      parc: (await login('parc@convoi.example')).accessToken,
      conducteur: (await login('m.martin@convoi.example', { device: device(`tb-${Date.now()}`) })).accessToken,
    };
    truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } });
    driver = (await prisma.user.findUniqueOrThrow({ where: { email: 'm.martin@convoi.example' }, include: { driver: true } })).driver;
    await clean();

    const years = ok(await api('GET', '/cost/settings', { token: tokens.compta })).years;
    const thisYear = new Date().getUTCFullYear();
    if (!years.some((y) => y.year <= thisYear)) {
      ok(await api('PUT', `/cost/settings/${TEST_YEAR}`, {
        token: tokens.compta,
        body: { pmssMonthlyCents: 400_500, fuelZone: ZONE, fuelMode: 'LIVE', ticpeRefundCentsPerHl: 0, fuelCardDiscountPpm: 0, marginAlertPpm: 100_000, toVerify: true },
      }));
      createdYear = TEST_YEAR;
    }
    // Un camion et un conducteur chiffrés, un prix du gazole
    ok(await api('PUT', `/cost/trucks/${truck.id}`, { token: tokens.compta, body: { holding: 'LOA', monthlyRentCents: 200_000, consumptionDeciL: 300, annualKm: 110_000, maintenancePerKmMc: 2_000 } }));
    ok(await api('PUT', `/cost/drivers/${driver.id}`, { token: tokens.compta, body: { baseMonthlyCents: 250_000, atmpRatePpm: 23_000, travelDirectAnnualCents: 0 } }));
    const zone = ok(await api('GET', '/cost/overview', { token: tokens.compta })).settings.fuelZone;
    const added = ok(await api('POST', '/cost/fuel', { token: tokens.compta, body: { priceTtcMc: 120_000, zone } }), 201);
    priceRows.push(added.id);
  });
  after(async () => {
    await clean();
    await stopApi();
  });

  test('droits : SUPER_ADMIN et COMPTA seulement', async () => {
    for (const [method, path, body] of [['GET', '/cost/margins'], ['POST', '/cost/simulate', {}]]) {
      assert.equal((await api(method, path, { body })).status, 401, `${path} sans jeton`);
      for (const role of ['exploitation', 'rh', 'parc', 'conducteur']) {
        assert.equal((await api(method, path, { token: tokens[role], body })).status, 403, `${path} refusé à ${role}`);
      }
      for (const role of ['admin', 'compta']) assert.equal((await api(method, path, { token: tokens[role], body })).status, 200, `${path} permis à ${role}`);
    }
  });

  test('vue d’ensemble : répartition global et par camion, trajet type du simulateur', async () => {
    const view = ok(await api('GET', '/cost/overview', { token: tokens.compta }));
    const row = view.dashboard.trucks.find((t) => t.code === 'T-4521');
    const b = row.breakdown;
    assert.ok(b.fuelCents > 0 && b.driverCents > 0 && b.vehicleCents > 0);
    assert.equal(b.fuelCents + b.driverCents + b.vehicleCents + b.structureCents, row.fullPerDayCents);
    assert.ok(view.dashboard.global.breakdown, 'répartition de l’ensemble');
    assert.equal(view.dashboard.trucks.find((t) => t.hasSheet === false).breakdown, null, 'camion sans fiche : pas de répartition');
    const sim = view.dashboard.simulator;
    assert.deepEqual([sim.tripKm, sim.tripDays], [470, 1]);
    assert.ok(sim.emptyKmPct >= 0 && sim.emptyKmPct <= 40);
  });

  test('courbe du gazole : prix du jour, de la zone et de la France, et prix de revient au km correspondant', async () => {
    const zone = ok(await api('GET', '/cost/overview', { token: tokens.compta })).settings.fuelZone;
    const day = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
    for (const [daysAgo, ttc, zoneName, source] of [[4, 140_000, zone, 'DEMO'], [3, 150_000, zone, 'LIVE'], [2, 180_000, zone, 'LIVE'], [2, 175_000, 'FR', 'LIVE']]) {
      const row = await prisma.fuelPrice.create({ data: { day: new Date(day(daysAgo)), zone: zoneName, priceTtcMc: ttc, stationCount: 100, source } });
      priceRows.push(row.id);
    }
    const series = ok(await api('GET', '/cost/overview', { token: tokens.compta })).dashboard.fuelSeries;
    const a = series.find((p) => p.day === day(3));
    const c = series.find((p) => p.day === day(2));
    assert.deepEqual([a.zoneTtcMc, a.nationalTtcMc], [150_000, null]);
    assert.deepEqual([c.zoneTtcMc, c.nationalTtcMc], [180_000, 175_000], 'France et zone sur la même ligne du jour');
    assert.equal(series.find((p) => p.day === day(4)).demo, true, 'un prix de démonstration est signalé comme tel');
    assert.deepEqual([a.demo, c.demo], [false, false], 'un relevé réel n’est jamais marqué démonstration');
    assert.ok(c.fullPerKmMc > a.fullPerKmMc, 'gazole plus cher : prix de revient au km plus haut');
    assert.ok(c.fuelNetMc > a.fuelNetMc);
    const days = series.map((p) => p.day);
    assert.deepEqual(days, [...days].sort(), 'ordre chronologique');
  });

  test('marge par client : devis reliés à un calcul, brouillons et refusés exclus, trié par marge', async () => {
    const [cheap, dear] = await Promise.all([calculation(`${TAG}-a`, 50_000), calculation(`${TAG}-b`, 90_000)]);
    const mk = async (name) =>
      ok(await api('POST', '/clients', { token: tokens.compta, body: { name: `Client ${TAG} ${name}`, address: '1 rue du Test', postalCode: '69400', city: 'Villefranche-sur-Saône' } }), 201);
    clients = { bon: await mk('bon'), perte: await mk('perte'), neuf: await mk('neuf') };
    const quote = async (client, lines, status) => {
      const q = ok(await api('POST', '/quotes', { token: tokens.compta, body: { clientId: client.id, lines: lines.map((l) => ({ designation: 'Transport', quantity: 1, vatRate: 20, ...l })) } }), 201);
      await prisma.quote.update({ where: { id: q.id }, data: { status } });
      return q;
    };
    await quote(clients.bon, [{ unitPriceHt: 800, costCalculationId: cheap.id }, { unitPriceHt: 60 }], 'SENT'); // 800 € - 500 € ; la ligne non reliée ne compte pas
    await quote(clients.bon, [{ unitPriceHt: 1000, costCalculationId: cheap.id }], 'ACCEPTED'); // 1 000 € - 500 €
    await quote(clients.perte, [{ unitPriceHt: 800, costCalculationId: dear.id }], 'CONVERTED'); // 800 € - 900 € : à perte
    await quote(clients.bon, [{ unitPriceHt: 5000, costCalculationId: cheap.id }], 'DRAFT'); // brouillon : ignoré
    await quote(clients.perte, [{ unitPriceHt: 5000, costCalculationId: cheap.id }], 'REFUSED'); // refusé : ignoré
    await quote(clients.neuf, [{ unitPriceHt: 5000 }], 'SENT'); // aucune ligne reliée : absent

    const res = ok(await api('GET', '/cost/margins', { token: tokens.compta }));
    const mine = res.clients.filter((c) => c.name.startsWith(`Client ${TAG}`));
    assert.deepEqual(mine.map((c) => c.name), [`Client ${TAG} bon`, `Client ${TAG} perte`], 'le plus rentable d’abord ; sans devis relié : absent');
    const [bon, perte] = mine;
    assert.deepEqual(
      [bon.quotes, bon.lines, bon.revenueCents, bon.costCents, bon.marginCents, bon.marginPercent, bon.level],
      [2, 2, 180_000, 100_000, 80_000, 44.4, 'OK'],
    );
    assert.deepEqual([perte.revenueCents, perte.costCents, perte.marginCents, perte.marginPercent, perte.level], [80_000, 90_000, -10_000, -12.5, 'NEGATIVE']);
    const sorted = res.clients.map((c) => c.marginCents);
    assert.deepEqual(sorted, [...sorted].sort((x, y) => y - x), 'trié par marge décroissante');
    assert.ok(res.total.clients >= 2 && Number.isInteger(res.alertPpm));
    assert.equal(res.total.marginCents, res.clients.reduce((sum, c) => sum + c.marginCents, 0));
    assert.deepEqual(res.statuses, ['SENT', 'ACCEPTED', 'CONVERTED']);
  });

  describe('simulateur « et si »', () => {
    const simulate = (body) => api('POST', '/cost/simulate', { token: tokens.compta, body });

    test('curseurs neutres : le scénario est identique à la situation actuelle, et rien n’est enregistré', async () => {
      const before = await prisma.auditLog.count();
      const calculations = await prisma.costCalculation.count();
      const res = ok(await simulate({}));
      assert.deepEqual(res.scenario, res.baseline);
      assert.ok(res.trucks >= 1);
      assert.ok(res.baseline.perKmMc > 0 && res.baseline.trip.totalCents > 0);
      assert.equal(await prisma.auditLog.count(), before, 'aucune écriture dans le journal');
      assert.equal(await prisma.costCalculation.count(), calculations, 'aucun calcul enregistré');
      // Le coût au km de la simulation est celui du tableau de bord
      const view = ok(await api('GET', '/cost/overview', { token: tokens.compta }));
      assert.equal(res.baseline.perKmMc, view.dashboard.global.fullPerKmMc);
    });

    test('gazole, salaires et km à vide agissent chacun sur les bons chiffres', async () => {
      const neutral = ok(await simulate({}));
      const fuel = ok(await simulate({ fuelPct: 30 }));
      assert.equal(fuel.scenario.fuelTtcMc, Math.round(neutral.baseline.fuelTtcMc * 1.3));
      assert.ok(fuel.scenario.perKmMc > neutral.baseline.perKmMc);
      assert.equal(fuel.scenario.driverCentsPerDay, neutral.baseline.driverCentsPerDay, 'le gazole ne touche pas le conducteur');
      assert.deepEqual(fuel.baseline, neutral.baseline, 'la référence ne bouge pas avec les curseurs');
      const cheaper = ok(await simulate({ fuelPct: -20 }));
      assert.ok(cheaper.scenario.perKmMc < neutral.baseline.perKmMc);

      const salary = ok(await simulate({ salaryPct: 10 }));
      assert.ok(salary.scenario.driverCentsPerDay > neutral.baseline.driverCentsPerDay);
      assert.equal(salary.scenario.fuelNetMc, neutral.baseline.fuelNetMc, 'les salaires ne touchent pas le gazole');
      assert.ok(salary.scenario.trip.totalCents > neutral.baseline.trip.totalCents);

      // Plus de km à vide : le coût au km parcouru ne change pas, celui du km en charge et du trajet montent
      const empty = ok(await simulate({ emptyKmPct: 40 }));
      assert.equal(empty.scenario.perKmMc, neutral.baseline.perKmMc);
      assert.ok(empty.scenario.perLoadedKmMc > neutral.baseline.perLoadedKmMc);
      assert.ok(empty.scenario.trip.emptyKm > neutral.baseline.trip.emptyKm);
      assert.ok(empty.scenario.trip.totalCents > neutral.baseline.trip.totalCents);
      const none = ok(await simulate({ emptyKmPct: 0 }));
      assert.deepEqual([none.scenario.trip.emptyKm, none.scenario.perLoadedKmMc], [0, none.scenario.perKmMc]);
    });

    test('trajet type : km, jours et péages se chiffrent avec le moteur du calculateur', async () => {
      const res = ok(await simulate({ emptyKmPct: 0, tripKm: 100, tripDays: 2, tripTollsCents: 1_500 }));
      const t = res.scenario.trip;
      assert.deepEqual([t.km, t.tollsCents], [100, 1_500]);
      assert.equal(t.totalCents, t.ckCents + t.ccCents + t.cjCents + t.tollsCents);
      assert.equal(t.ccCents, 2 * res.scenario.driverCentsPerDay, 'deux jours de conducteur');
    });

    test('valeurs hors des bornes : refusées (400)', async () => {
      for (const bad of [{ fuelPct: 31 }, { fuelPct: -21 }, { salaryPct: 11 }, { salaryPct: -1 }, { emptyKmPct: 41 }, { emptyKmPct: -1 }, { fuelPct: 1.5 }, { tripKm: 0 }, { tripDays: 31 }, { tripTollsCents: -1 }, { fuelPct: 'x' }, { inconnu: 1 }]) {
        assert.equal((await simulate(bad)).status, 400, JSON.stringify(bad));
      }
    });
  });
});
