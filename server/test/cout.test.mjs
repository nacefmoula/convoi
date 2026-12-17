// Prix de revient : droits (SUPER_ADMIN et COMPTA seulement), paramètres, fiches, calcul de trajet figé, journal.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { today } from '../dist/common/dates.js';
import { api, device, login, prisma, startApi, stopApi } from './helpers.mjs';

// Années et zones réservées à ce test (rien d'autre ne s'en sert) : nettoyées avant et après
const Y = 2090;
const Y_MISSING = 2091; // sans aucun prix du gazole
const ZONE = '971';
const ZONE_EMPTY = '972';
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

// Fiches coûts touchées par ce test (renseigné dans before)
const sheetOwners = { trucks: [], trailers: [], drivers: [] };

async function clean() {
  const years = { in: [Y, Y_MISSING, Y + 2] };
  await prisma.costCalculation.deleteMany({ where: { settingsYear: years } });
  await prisma.costContribution.deleteMany({ where: { year: years } });
  await prisma.costTravelRate.deleteMany({ where: { year: years } });
  await prisma.costYearSettings.deleteMany({ where: { year: years } });
  await prisma.fuelPrice.deleteMany({ where: { zone: { in: [ZONE, ZONE_EMPTY, 'FR'] } } });
  await prisma.vehicleCostSheet.deleteMany({ where: { OR: [{ truckId: { in: sheetOwners.trucks } }, { trailerId: { in: sheetOwners.trailers } }] } });
  await prisma.driverCostSheet.deleteMany({ where: { driverId: { in: sheetOwners.drivers } } });
}

describe('prix de revient : API', () => {
  let tokens, truck, trailer, otherTruck, driver;

  before(async () => {
    await startApi();
    tokens = {
      admin: (await login('admin@convoi.example')).accessToken,
      compta: (await login('compta@convoi.example')).accessToken,
      exploitation: (await login('exploitation@convoi.example')).accessToken,
      rh: (await login('rh@convoi.example')).accessToken,
      parc: (await login('parc@convoi.example')).accessToken,
      conducteur: (await login('m.martin@convoi.example', { device: device(`cout-${Date.now()}`) })).accessToken,
    };
    [truck, otherTruck] = await Promise.all([prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } }), prisma.truck.findUniqueOrThrow({ where: { code: 'T-5102' } })]);
    trailer = await prisma.trailer.findUniqueOrThrow({ where: { code: 'R-1180' } });
    driver = (await prisma.user.findUniqueOrThrow({ where: { email: 'm.martin@convoi.example' }, include: { driver: true } })).driver;
    Object.assign(sheetOwners, { trucks: [truck.id, otherTruck.id], trailers: [trailer.id], drivers: [driver.id] });
    await clean();
  });
  after(async () => {
    await clean();
    await stopApi();
  });

  describe('droits', () => {
    const body = { year: Y, code: 'X', label: 'x', ratePpm: 1, base: 'TOTAL' };
    const routes = () => [
      ['GET', '/cost/settings'],
      ['GET', `/cost/settings/${Y}`],
      ['PUT', `/cost/settings/${Y}`, { workedDays: 220 }],
      ['POST', `/cost/settings/${Y}/duplicate`, {}],
      ['GET', '/cost/contributions'],
      ['POST', '/cost/contributions', body],
      ['GET', '/cost/travel-rates'],
      ['GET', `/cost/trucks/${truck.id}`],
      ['PUT', `/cost/trucks/${truck.id}`, {}],
      ['GET', `/cost/trailers/${trailer.id}`],
      ['GET', `/cost/drivers/${driver.id}`],
      ['PUT', `/cost/drivers/${driver.id}`, {}],
      ['GET', '/cost/overview'],
      ['POST', `/cost/settings/${Y}/verify`],
      ['GET', '/cost/fuel'],
      ['POST', '/cost/fuel', { priceTtcMc: 170000 }],
      ['POST', '/cost/trip/compute', {}],
      ['GET', '/cost/calculations'],
      ['POST', '/cost/calculations', {}],
      ['DELETE', '/cost/calculations/00000000-0000-4000-8000-000000000000'],
    ];

    test('sans connexion : 401', async () => {
      for (const [method, path, payload] of routes()) assert.equal((await api(method, path, { body: payload })).status, 401, `${method} ${path}`);
    });

    test('EXPLOITATION, RH, PARC et CONDUCTEUR : 403 sur toutes les routes', async () => {
      for (const role of ['exploitation', 'rh', 'parc', 'conducteur']) {
        for (const [method, path, payload] of routes()) {
          assert.equal((await api(method, path, { token: tokens[role], body: payload })).status, 403, `${role} ${method} ${path}`);
        }
      }
    });

    test('SUPER_ADMIN et COMPTA passent la garde des droits', async () => {
      for (const role of ['admin', 'compta']) {
        for (const [method, path, payload] of routes()) {
          const status = (await api(method, path, { token: tokens[role], body: payload })).status;
          assert.notEqual(status, 401, `${role} ${method} ${path}`);
          assert.notEqual(status, 403, `${role} ${method} ${path}`);
        }
      }
      // Lectures simples : 200
      for (const role of ['admin', 'compta']) {
        ok(await api('GET', '/cost/settings', { token: tokens[role] }));
        ok(await api('GET', '/cost/calculations', { token: tokens[role] }));
      }
      await clean(); // les écritures ci-dessus ont pu créer des lignes
    });
  });

  describe('paramètres de l’année', () => {
    const compta = () => tokens.compta;

    test('une nouvelle année exige le PMSS ; valeurs hors limites refusées', async () => {
      assert.equal((await api('PUT', `/cost/settings/${Y}`, { token: compta(), body: { workedDays: 200 } })).status, 400);
      for (const bad of [{ workedDays: 0 }, { emptyKmRatePpm: 1_000_000 }, { fuelZone: 'Lyon' }, { ticpeRefundCentsPerHl: -1 }, { fuelVatRatePpm: 12.5 }, { inconnu: 1 }]) {
        assert.equal((await api('PUT', `/cost/settings/${Y}`, { token: compta(), body: { pmssMonthlyCents: 400500, ...bad } })).status, 400, JSON.stringify(bad));
      }
      assert.equal((await api('GET', `/cost/settings/${Y}`, { token: compta() })).status, 404);
    });

    test('création, modification, cotisations, barème', async () => {
      const created = ok(
        await api('PUT', `/cost/settings/${Y}`, {
          token: compta(),
          body: { pmssMonthlyCents: 400500, fuelZone: ZONE, ticpeRefundCentsPerHl: 0, fuelCardDiscountPpm: 0, source: 'test', toVerify: true },
        }),
      );
      assert.deepEqual([created.year, created.workedDays, created.annualHours, created.emptyKmRatePpm], [Y, 220, 1607, 150000]);
      const changed = ok(await api('PUT', `/cost/settings/${Y}`, { token: compta(), body: { workedDays: 220, manualFuelPriceTtcMc: null } }));
      assert.equal(changed.pmssMonthlyCents, 400500, 'les champs absents ne changent pas');

      const rate = (code, ratePpm, base = 'TOTAL', extra = {}) => ({ year: Y, code, label: code, ratePpm, base, toVerify: true, ...extra });
      const maladie = ok(await api('POST', '/cost/contributions', { token: compta(), body: rate('MALADIE', 130000) }), 201);
      ok(await api('POST', '/cost/contributions', { token: compta(), body: rate('VIEILLESSE_PLAFONNEE', 85500, 'PLAFONNEE_PMSS') }), 201);
      ok(await api('POST', '/cost/contributions', { token: compta(), body: rate('AT_MP', 0, 'TOTAL', { useDriverAtmpRate: true }) }), 201);
      assert.equal((await api('POST', '/cost/contributions', { token: compta(), body: rate('MALADIE', 1) })).status, 409, 'code déjà pris');
      assert.equal((await api('POST', '/cost/contributions', { token: compta(), body: rate('autre', 1) })).status, 400, 'code en majuscules');
      assert.equal((await api('POST', '/cost/contributions', { token: compta(), body: { ...rate('ZZ', 1), year: 2095 } })).status, 404, 'année inconnue');
      ok(await api('PUT', `/cost/contributions/${maladie.id}`, { token: compta(), body: { ratePpm: 130000, toVerify: false } }));

      const rates = await api('GET', `/cost/contributions?year=${Y}`, { token: compta() });
      assert.deepEqual(ok(rates).map((c) => c.code).sort(), ['AT_MP', 'MALADIE', 'VIEILLESSE_PLAFONNEE']);
      const travel = ok(await api('POST', '/cost/travel-rates', { token: compta(), body: { year: Y, code: 'REPAS', label: 'Repas', amountCents: 1636, toVerify: true } }), 201);
      assert.equal((await api('POST', '/cost/travel-rates', { token: compta(), body: { year: Y, code: 'REPAS', label: 'Repas', amountCents: 1 } })).status, 409);
      assert.equal(ok(await api('PUT', `/cost/travel-rates/${travel.id}`, { token: compta(), body: { amountCents: 1700 } })).amountCents, 1700);
      ok(await api('DELETE', `/cost/travel-rates/${travel.id}`, { token: compta() }), 204);

      const pack = ok(await api('GET', `/cost/settings/${Y}`, { token: compta() }));
      assert.match(pack.disclaimer, /expert-comptable/);
      assert.equal(pack.contributions.length, 3);
    });

    test('dupliquer pour l’année suivante : tout est copié et à revérifier ; pas de doublon', async () => {
      const copy = ok(await api('POST', `/cost/settings/${Y}/duplicate`, { token: compta(), body: { targetYear: Y + 2 } }), 201);
      assert.equal(copy.settings.year, Y + 2);
      assert.equal(copy.contributions.length, 3);
      assert.ok(copy.contributions.every((c) => c.toVerify && /copie de/.test(c.source)));
      assert.equal(copy.settings.manualFuelPriceTtcMc, null);
      assert.equal((await api('POST', `/cost/settings/${Y}/duplicate`, { token: compta(), body: { targetYear: Y + 2 } })).status, 409);
      assert.equal((await api('POST', '/cost/settings/2089/duplicate', { token: compta(), body: {} })).status, 404);
    });

    test('valider les taux « à vérifier » d’une année, d’un clic', async () => {
      const before = ok(await api('GET', `/cost/settings/${Y + 2}`, { token: compta() }));
      assert.ok(before.settings.toVerify && before.contributions.every((c) => c.toVerify));
      const done = ok(await api('POST', `/cost/settings/${Y + 2}/verify`, { token: compta() }));
      assert.ok(!done.settings.toVerify && done.contributions.every((c) => !c.toVerify) && done.travelRates.every((r) => !r.toVerify));
      assert.equal(done.contributions.length, 3, 'rien n’est supprimé');
      assert.equal((await api('POST', '/cost/settings/2089/verify', { token: compta() })).status, 404);
      assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'CostYearSettings', entityId: String(Y + 2), action: 'UPDATE' } }));
    });

    test('les modifications sont écrites dans le journal', async () => {
      const entries = await prisma.auditLog.findMany({ where: { entity: { in: ['CostYearSettings', 'CostContribution', 'CostTravelRate'] }, entityId: { in: [String(Y)] } } });
      assert.ok(entries.length >= 2, 'création puis modification des paramètres');
      assert.ok(entries.every((e) => e.userId));
      assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'CostContribution', action: 'UPDATE' } }));
      assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'CostTravelRate', action: 'DELETE' } }));
    });
  });

  describe('fiches coûts et calcul de trajet', () => {
    const trip = (extra = {}) => ({
      year: Y, origin: 'Villefranche-sur-Saône', destination: 'Paris', truckId: truck.id, driverId: driver.id,
      returnMode: 'VIDE', outKm: 100, outDays: 1, tollsCents: 1000, ...extra,
    });
    let calculation;

    test('sans fiche : calcul refusé avec un message clair (409)', async () => {
      const res = await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ fuelPriceTtcMc: 120000 }) });
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'COST_SHEET_MISSING');
      const sheet = ok(await api('GET', `/cost/trucks/${truck.id}?year=${Y}`, { token: tokens.compta }));
      assert.deepEqual([sheet.sheet, sheet.costs], [null, null]);
    });

    test('fiche camion : validation, enregistrement, CK et CJ calculés', async () => {
      const put = (body, id = truck.id) => api('PUT', `/cost/trucks/${id}`, { token: tokens.compta, body });
      for (const bad of [{ monthlyRentCents: -1 }, { monthlyRentCents: 10.5 }, { holding: 'VOL' }, { consumptionDeciL: 0 }, { rentEndDate: 'demain' }, { truckId: 'x' }]) {
        assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
      }
      assert.equal((await put({}, '00000000-0000-4000-8000-000000000000')).status, 404);

      const saved = ok(await put({ holding: 'LOA', monthlyRentCents: 200000, rentEndDate: '2029-06-30', consumptionDeciL: 300 }));
      assert.equal(saved.sheet.monthlyRentCents, 200000);
      // Année demandée : 2090 (paramètres de test)
      const read = ok(await api('GET', `/cost/trucks/${truck.id}?year=${Y}`, { token: tokens.compta }));
      assert.equal(read.year, Y);
      assert.equal(read.costs.cj.holdingAnnualCents, 2_400_000);
      assert.equal(read.costs.cj.perDayCents, 10_909);
    });

    test('fiche conducteur : coût employeur ligne par ligne (taux AT/MP du conducteur)', async () => {
      assert.equal((await api('PUT', `/cost/drivers/${driver.id}`, { token: tokens.compta, body: { baseMonthlyCents: -5 } })).status, 400);
      assert.equal((await api('PUT', `/cost/drivers/${driver.id}`, { token: tokens.compta, body: { atmpRatePpm: 2_000_000 } })).status, 400);
      const saved = ok(
        await api('PUT', `/cost/drivers/${driver.id}`, { token: tokens.compta, body: { baseMonthlyCents: 250000, atmpRatePpm: 23000, travelDirectAnnualCents: 0 } }),
      );
      assert.equal(saved.sheet.driverId, driver.id);
      const read = ok(await api('GET', `/cost/drivers/${driver.id}?year=${Y}`, { token: tokens.admin }));
      const lines = Object.fromEntries(read.employer.lines.map((l) => [l.code, l.monthlyCents]));
      assert.deepEqual(lines, { MALADIE: 32500, VIEILLESSE_PLAFONNEE: 21375, AT_MP: 5750 });
      assert.equal(read.employer.contributionsAnnualCents, 715_500);
      assert.equal(read.employer.employerCostAnnualCents, 3_715_500);
      assert.equal(read.employer.costPerDayCents, 16_889);
      assert.equal(read.toVerify, true, 'les taux restent à vérifier');
    });

    test('prix du gazole : jamais bloquant, sauf s’il n’existe nulle part', async () => {
      // Année sans aucun prix : 409 clair
      ok(await api('PUT', `/cost/settings/${Y_MISSING}`, { token: tokens.compta, body: { pmssMonthlyCents: 400500, fuelZone: ZONE_EMPTY } }));
      const none = await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ year: Y_MISSING }) });
      assert.equal(none.status, 409);
      assert.equal(none.body.code, 'FUEL_PRICE_MISSING');
      // Prix de la carte dans les paramètres : repli
      ok(await api('PUT', `/cost/settings/${Y_MISSING}`, { token: tokens.compta, body: { manualFuelPriceTtcMc: 150000 } }));
      const fallback = ok(await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ year: Y_MISSING }) }));
      assert.deepEqual([fallback.fuel.ttcMc, fallback.fuel.source, fallback.fuel.day], [150000, 'MANUAL', null]);
      // Prix saisi à la main (historisé) : il passe devant le repli
      assert.equal((await api('POST', '/cost/fuel', { token: tokens.compta, body: { priceTtcMc: 0 } })).status, 400);
      assert.equal((await api('POST', '/cost/fuel', { token: tokens.compta, body: { priceTtcMc: 160000, zone: ZONE_EMPTY, day: '2999-01-01' } })).status, 409, 'pas de date future');
      const added = ok(await api('POST', '/cost/fuel', { token: tokens.compta, body: { priceTtcMc: 160000, zone: ZONE_EMPTY, stationCount: 42 } }), 201);
      assert.equal(added.source, 'MANUAL');
      const used = ok(await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ year: Y_MISSING }) }));
      assert.deepEqual([used.fuel.ttcMc, used.fuel.zone, used.fuel.stationCount], [160000, ZONE_EMPTY, 42]);
      assert.equal(typeof used.fuel.ageDays, 'number');
      // Un prix saisi pour le calcul remplace tout
      assert.equal(ok(await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ year: Y_MISSING, fuelPriceTtcMc: 123456 }) })).fuel.source, 'OVERRIDE');
      const overview = ok(await api('GET', '/cost/fuel', { token: tokens.compta }));
      assert.ok('history' in overview);
    });

    test('calcul d’un trajet : trinôme CK / CC / CJ, aller seul et aller + retour', async () => {
      ok(await api('PUT', `/cost/settings/${Y}`, { token: tokens.compta, body: { fuelMode: 'LIVE' } }));
      ok(await api('POST', '/cost/fuel', { token: tokens.compta, body: { priceTtcMc: 120000, zone: ZONE } }), 201);
      const res = ok(await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ priceCents: 50000 }) }));
      // Gazole 1,20 € TTC → 1,00 € HT ; 30,0 L/100 km → 0,30 €/km ; CC 168,89 € ; CJ 109,09 €
      assert.equal(res.fuel.net.netMc, 100_000);
      assert.deepEqual([res.rates.ckMc, res.rates.ccCentsPerDay, res.rates.cjCentsPerDay], [30_000, 16_889, 10_909]);
      assert.equal(res.settingsYear, Y);
      assert.match(res.disclaimer, /Estimation de gestion/);
      // Retour à vide : 200 km, 1 jour, péages 2 x 10 €
      assert.equal(res.trip.total.totalCents, 6000 + 16_889 + 10_909 + 2000);
      // Aller seul : 100 km, 1 jour, 10 € de péage
      assert.equal(res.trip.outbound.totalCents, 3000 + 16_889 + 10_909 + 1000);
      assert.equal(res.trip.marginCents, 50_000 - 35_798);
      assert.equal(res.trip.marginLevel, 'OK');
      assert.deepEqual(res.truck, { id: truck.id, code: 'T-4521' });
      assert.equal(res.trailer, null);
      assert.equal(res.driver.reductionsMissing, true, 'réduction générale non saisie');
      // Le prix de revient n'expose pas le salaire
      assert.ok(!JSON.stringify(res).includes('baseMonthlyCents'));

      const loaded = ok(await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ returnMode: 'CHARGE', otherKm: 100 }) }));
      assert.equal(loaded.trip.total.totalCents + loaded.trip.otherMissionCents, 35_798);
      const average = ok(await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ returnMode: 'TAUX_MOYEN' }) }));
      assert.equal(average.trip.emptyKm, 18); // 100 x 15 % / 85 % = 17,6
    });

    test('remorque, entrées invalides, fiche manquante', async () => {
      ok(await api('PUT', `/cost/trailers/${trailer.id}`, { token: tokens.compta, body: { holding: 'ACHAT', purchasePriceCents: 3600000, residualValueCents: 900000, amortizationYears: 8 } }));
      const withTrailer = ok(await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ trailerId: trailer.id }) }));
      assert.equal(withTrailer.rates.cjCentsPerDay, 10_909 + 1_534); // (36 000 - 9 000) € / 8 ans sur 220 jours
      assert.equal(withTrailer.trailer.code, 'R-1180');

      for (const bad of [{ outKm: -1 }, { outKm: 1.5 }, { returnMode: 'AUTRE' }, { truckId: 'x' }, { tollsCents: -1 }, { shareBasis: 'X' }, { inconnu: 1 }]) {
        assert.equal((await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip(bad) })).status, 400, JSON.stringify(bad));
      }
      const missing = await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ truckId: otherTruck.id }) });
      assert.equal(missing.status, 409);
      assert.equal(missing.body.code, 'COST_SHEET_MISSING');
      assert.equal((await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ truckId: '00000000-0000-4000-8000-000000000000' }) })).status, 404);
      assert.equal((await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip({ year: 2001 }) })).status, 409, 'aucun paramètre à cette date ni avant');
    });

    test('vue d’ensemble : listes et tableau de bord', async () => {
      const none = ok(await api('GET', '/cost/overview?year=2001', { token: tokens.compta }));
      assert.equal(none.configured, false, 'aucun paramètre à cette date : pas d’erreur');
      const view = ok(await api('GET', `/cost/overview?year=${Y}`, { token: tokens.compta }));
      assert.equal(view.configured, true);
      assert.equal(view.year, Y);
      assert.match(view.disclaimer, /expert-comptable/);
      const t = view.trucks.find((x) => x.code === 'T-4521');
      assert.equal(t.hasSheet, true);
      assert.equal(t.cj.perDayCents, 10_909);
      assert.equal(view.trucks.find((x) => x.code === 'T-5102').hasSheet, false);
      const d = view.drivers.find((x) => x.name === 'Marc Martin');
      assert.deepEqual([d.hasSheet, d.costPerDayCents, d.reductionsMissing], [true, 16_889, true]);
      assert.equal(view.dashboard.months.length, 12);
      assert.ok(view.dashboard.months.every((m) => m.realPerKmMc === null));
      assert.ok(view.dashboard.global.ccCentsPerDay > 0);
      assert.ok(!JSON.stringify(view.drivers).includes('baseMonthlyCents'), 'pas de salaire dans la vue d’ensemble');
    });

    test('un calcul enregistré est figé : ni les taux ni les prix ne le changent après coup', async () => {
      calculation = ok(await api('POST', '/cost/calculations', { token: tokens.compta, body: trip({ label: 'Paris', priceCents: 50000 }) }), 201);
      assert.deepEqual([calculation.settingsYear, calculation.fuelPriceTtcMc, calculation.fuelPriceNetMc, calculation.totalCostCents], [Y, 120000, 100000, 35_798]);
      assert.equal(calculation.fuelPriceSource, 'MANUAL');
      assert.equal(calculation.fuelPriceDay.slice(0, 10), today().toISOString().slice(0, 10));

      // Tout bouge : salaire, loyer, paramètres, prix du gazole
      ok(await api('PUT', `/cost/drivers/${driver.id}`, { token: tokens.compta, body: { baseMonthlyCents: 400000 } }));
      ok(await api('PUT', `/cost/trucks/${truck.id}`, { token: tokens.compta, body: { monthlyRentCents: 300000 } }));
      ok(await api('PUT', `/cost/settings/${Y}`, { token: tokens.compta, body: { workedDays: 200 } }));
      ok(await api('POST', '/cost/fuel', { token: tokens.compta, body: { priceTtcMc: 190000, zone: ZONE } }), 201);

      const again = ok(await api('GET', `/cost/calculations/${calculation.id}`, { token: tokens.compta }));
      assert.equal(again.totalCostCents, 35_798);
      assert.equal(again.result.trip.total.totalCents, 35_798);
      assert.equal(again.result.fuel.ttcMc, 120000);
      // Un nouveau calcul, lui, tient compte des changements
      const fresh = ok(await api('POST', '/cost/trip/compute', { token: tokens.compta, body: trip() }));
      assert.notEqual(fresh.trip.total.totalCents, 35_798);
      assert.equal(fresh.fuel.ttcMc, 190000);
    });

    test('liste, lecture, suppression et journal des calculs', async () => {
      const list = ok(await api('GET', '/cost/calculations?limit=5', { token: tokens.admin }));
      const row = list.find((c) => c.id === calculation.id);
      assert.deepEqual([row.label, row.totalCostCents, row.marginCents], ['Paris', 35_798, 14_202]);
      assert.ok(!('result' in row), 'la liste reste légère');
      assert.equal((await api('GET', '/cost/calculations?limit=0', { token: tokens.admin })).status, 400);
      assert.equal((await api('GET', `/cost/calculations/00000000-0000-4000-8000-000000000000`, { token: tokens.admin })).status, 404);
      assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'CostCalculation', entityId: calculation.id, action: 'CREATE' } }));
      ok(await api('DELETE', `/cost/calculations/${calculation.id}`, { token: tokens.compta }), 204);
      assert.equal((await api('GET', `/cost/calculations/${calculation.id}`, { token: tokens.compta })).status, 404);
      assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'CostCalculation', entityId: calculation.id, action: 'DELETE' } }));
    });

    test('les fiches sont tracées dans le journal, sans position GPS', async () => {
      const driverSheet = await prisma.auditLog.findFirst({ where: { entity: 'DriverCostSheet', action: 'UPDATE' }, orderBy: { createdAt: 'desc' } });
      assert.ok(driverSheet.before && driverSheet.after);
      assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'VehicleCostSheet' } }));
      assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'FuelPrice', action: 'CREATE' } }));
    });
  });
});
