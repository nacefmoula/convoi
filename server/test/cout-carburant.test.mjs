// Prix de revient : relevé du gazole sur le site officiel (SOURCE SIMULÉE : aucun appel à Internet), repli, historique, droits.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { today } from '../dist/common/dates.js';
import { FuelSourceError, FuelSourceService } from '../dist/modules/cost/fuel-source.service.js';
import { api, login, prisma, startApi, stopApi } from './helpers.mjs';

const MOCK_PORT = 3998;
const ZONE = '38,69';
const TEST_YEAR = 2001; // créée seulement si aucun paramètre n'existe
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

/** Source simulée : répond selon `scenario` et garde les filtres reçus. */
const mock = { scenario: 'ok', calls: [], departmentAvg: 1.9554, nationalAvg: 1.9416 };
const source = createServer((request, response) => {
  const url = new URL(request.url, 'http://mock');
  const where = url.searchParams.get('where') ?? '';
  mock.calls.push({ where, select: url.searchParams.get('select'), limit: url.searchParams.get('limit') });
  const send = (status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const departments = where.includes('code_departement');
  switch (mock.scenario) {
    case 'down':
      return send(503, { error_code: 'unavailable' });
    case 'garbage':
      return send(200, '<html>maintenance</html>');
    case 'empty':
      return send(200, { total_count: 0, results: [] });
    case 'absurd':
      return send(200, { total_count: 1, results: [{ prix: 19.5, n: 12 }] });
    case 'no-price':
      return send(200, { total_count: 1, results: [{ prix: null, n: 0 }] });
    default:
      return send(200, { total_count: 1, results: [departments ? { prix: mock.departmentAvg, n: 372 } : { prix: mock.nationalAvg, n: 9258 }] });
  }
});

describe('prix du gazole : relevé officiel (source simulée)', () => {
  let tokens, createdYear;
  const call = (role) => ({ token: tokens[role] });

  const liveRows = (zone) => prisma.fuelPrice.findMany({ where: { zone, source: 'LIVE', day: today() } });

  before(async () => {
    await new Promise((resolve) => source.listen(MOCK_PORT, '127.0.0.1', resolve));
    await startApi({ FUEL_API_URL: `http://127.0.0.1:${MOCK_PORT}/records` });
    tokens = {
      admin: (await login('admin@convoi.example')).accessToken,
      compta: (await login('compta@convoi.example')).accessToken,
      exploitation: (await login('exploitation@convoi.example')).accessToken,
      rh: (await login('rh@convoi.example')).accessToken,
      parc: (await login('parc@convoi.example')).accessToken,
    };
    // Il faut des paramètres (zone, TVA, TICPE) : on en crée seulement s'il n'y en a aucun pour l'année en cours
    const years = ok(await api('GET', '/cost/settings', call('compta'))).years;
    const thisYear = Number(today().toISOString().slice(0, 4));
    if (!years.some((y) => y.year <= thisYear)) {
      ok(await api('PUT', `/cost/settings/${TEST_YEAR}`, { ...call('compta'), body: { pmssMonthlyCents: 400500, fuelZone: ZONE, fuelMode: 'LIVE', toVerify: true } }));
      createdYear = TEST_YEAR;
    }
    await prisma.fuelPrice.deleteMany({ where: { source: 'LIVE', day: today() } });
  });

  after(async () => {
    await prisma?.fuelPrice.deleteMany({ where: { source: 'LIVE', day: today() } });
    if (createdYear) await prisma?.costYearSettings.deleteMany({ where: { year: createdYear } });
    await stopApi();
    await new Promise((resolve) => source.close(resolve));
  });

  test('droits : SUPER_ADMIN et COMPTA seulement', async () => {
    assert.equal((await api('POST', '/cost/fuel/refresh')).status, 401);
    for (const role of ['exploitation', 'rh', 'parc']) {
      assert.equal((await api('POST', '/cost/fuel/refresh', call(role))).status, 403, role);
    }
    assert.equal(mock.calls.length, 0, 'un refus ne doit pas interroger la source');
  });

  test('relevé : moyenne de la zone et de la France, historisée, requête sans donnée privée', async () => {
    const result = ok(await api('POST', '/cost/fuel/refresh', call('compta')));
    assert.equal(result.ok, true);
    const [zone, national] = result.results;
    assert.deepEqual([zone.zone, zone.ok, zone.priceTtcMc, zone.stationCount], [ZONE, true, 195_540, 372]);
    assert.deepEqual([national.zone, national.ok, national.priceTtcMc, national.stationCount], ['FR', true, 194_160, 9258]);

    // Ce qui est demandé à la source : gazole, récent, départements de la zone puis pas de filtre de département
    assert.equal(mock.calls.length, 2);
    assert.match(mock.calls[0].where, /gazole_prix > 0/);
    assert.match(mock.calls[0].where, /gazole_maj >= date'\d{4}-\d{2}-\d{2}'/);
    assert.match(mock.calls[0].where, /code_departement in \("38","69"\)/);
    assert.doesNotMatch(mock.calls[1].where, /code_departement/);
    assert.equal(mock.calls[0].limit, '1');

    const rows = await liveRows(ZONE);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].priceTtcMc, rows[0].stationCount], [195_540, 372]);
    assert.equal((await liveRows('FR'))[0].priceTtcMc, 194_160);
    assert.ok(
      await prisma.auditLog.count({ where: { entity: 'FuelPrice', entityId: rows[0].id, action: 'CREATE', userId: { not: null } } }),
      'le relevé manuel est écrit dans le journal, avec son auteur',
    );

    const overview = ok(await api('GET', '/cost/fuel', call('compta')));
    assert.equal(overview.lastRefresh.ok, true);
    assert.equal(overview.lastRefresh.manual, true);
    assert.equal(overview.national.priceTtcMc, 194_160);
    if (overview.mode === 'LIVE' && overview.zone === ZONE) {
      assert.deepEqual([overview.current.source, overview.current.ttcMc], ['LIVE', 195_540]);
      assert.ok(overview.current.net.netMc < overview.current.ttcMc, 'prix de revient du litre = HT − TICPE − remise, donc sous le TTC');
    }
    // Paramètres par défaut (TVA 20 % récupérable, ni TICPE ni remise) : 1,9554 € TTC → 1,6295 € le litre
    if (createdYear) assert.deepEqual([overview.current.net.htMc, overview.current.net.netMc], [162_950, 162_950]);
  });

  test('un second relevé le même jour remplace le premier (une ligne par zone et par jour)', async () => {
    mock.departmentAvg = 1.9;
    ok(await api('POST', '/cost/fuel/refresh', call('admin')));
    const rows = await liveRows(ZONE);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].priceTtcMc, 190_000);
    assert.equal((await liveRows('FR')).length, 1);
  });

  test('deux demandes en même temps ne font qu’un relevé', async () => {
    mock.calls.length = 0;
    const [a, b] = await Promise.all([api('POST', '/cost/fuel/refresh', call('compta')), api('POST', '/cost/fuel/refresh', call('admin'))]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(mock.calls.length, 2, 'une requête pour la zone, une pour la France');
    assert.equal((await liveRows(ZONE)).length, 1);
  });

  describe('si la source ne répond pas : jamais de blocage, la dernière valeur reste', () => {
    for (const [scenario, expected] of [
      ['down', /répondu 503/],
      ['garbage', /ne répond pas/],
      ['empty', /Aucune station/],
      ['no-price', /Aucune station/],
      ['absurd', /invraisemblable/],
    ]) {
      test(`source « ${scenario} »`, async () => {
        mock.departmentAvg = 1.9554;
        const before = await prisma.fuelPrice.findFirst({ where: { zone: ZONE, source: 'LIVE', day: today() } });
        mock.scenario = scenario;
        try {
          const result = ok(await api('POST', '/cost/fuel/refresh', call('compta')));
          assert.equal(result.ok, false);
          assert.ok(result.results.every((r) => !r.ok && expected.test(r.error)), JSON.stringify(result.results));
          assert.equal(result.fuel.lastRefresh.ok, false);
          // La dernière valeur reste lisible et utilisable
          assert.equal(result.fuel.national.priceTtcMc, 194_160);
          const after = await prisma.fuelPrice.findFirst({ where: { zone: ZONE, source: 'LIVE', day: today() } });
          assert.deepEqual([after.id, after.priceTtcMc], [before.id, before.priceTtcMc], 'historique intact');
        } finally {
          mock.scenario = 'ok';
        }
      });
    }

    test('source injoignable (aucun serveur à l’adresse)', async () => {
      const dead = new FuelSourceService();
      const saved = process.env.FUEL_API_URL;
      process.env.FUEL_API_URL = 'http://127.0.0.1:1/records';
      try {
        await assert.rejects(dead.average(['38']), (error) => error instanceof FuelSourceError && /ne répond pas/.test(error.message));
      } finally {
        process.env.FUEL_API_URL = saved;
      }
    });

    test('la saisie manuelle du prix de la carte reste possible', async () => {
      mock.scenario = 'down';
      try {
        const entered = ok(await api('POST', '/cost/fuel', { ...call('compta'), body: { priceTtcMc: 170_000, zone: ZONE } }), 201);
        assert.equal(entered.source, 'MANUAL');
        await prisma.fuelPrice.delete({ where: { id: entered.id } });
      } finally {
        mock.scenario = 'ok';
      }
    });
  });

  test('numéro de département invalide : refusé avant tout appel', async () => {
    const service = new FuelSourceService();
    await assert.rejects(service.average(['38', '1;drop']), FuelSourceError);
  });
});
