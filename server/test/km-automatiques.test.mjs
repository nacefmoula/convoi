// Kilomètres automatiques depuis les adresses : géocodage et itinéraire SIMULÉS (aucun appel à Internet).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

// ---------- services simulés ----------
const PLACES = {
  lyon: { lon: 4.835, lat: 45.764, label: 'Lyon' },
  dijon: { lon: 5.0415, lat: 47.322, label: 'Dijon' },
  'villefranche sur saone': { lon: 4.7189, lat: 45.9889, label: 'Villefranche-sur-Saône 69400' },
  flou: { lon: 2.0, lat: 46.0, label: 'Quelque part', score: 0.1 },
};
const key = ({ lon, lat }) => `${lon},${lat}`;
const DISTANCES = { [`${key(PLACES.lyon)};${key(PLACES.dijon)}`]: 196_430 }; // mètres

/** Service d'adresses + OSRM + OpenRouteService, dans un seul serveur local. */
function fakeServices() {
  const state = {
    geocoder: 'ok', route: 'ok', delayMs: 0,
    calls: { geocode: 0, route: 0, ors: 0 }, lastOrsAuth: null, lastOrsBody: null,
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    const later = () => new Promise((resolve) => setTimeout(resolve, state.delayMs));
    if (url.pathname === '/geocodage/search/') {
      state.calls.geocode++;
      await later();
      if (state.geocoder === 'down') return send(500, { error: 'panne' });
      if (state.geocoder === 'garbage') return send(200, '<html>pas du JSON');
      const q = url.searchParams.get('q').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const place = Object.entries(PLACES).find(([name]) => q.includes(name))?.[1];
      if (!place) return send(200, { features: [] });
      return send(200, { features: [{ geometry: { coordinates: [place.lon, place.lat] }, properties: { label: place.label, score: place.score ?? 0.95 } }] });
    }
    if (url.pathname.startsWith('/route/v1/driving/')) {
      state.calls.route++;
      await later();
      if (state.route === 'down') return send(500, { code: 'Error' });
      if (state.route === 'noroute') return send(400, { code: 'NoRoute', message: 'Impossible route' });
      const coords = url.pathname.split('/').pop();
      return send(200, { code: 'Ok', routes: [{ distance: DISTANCES[coords] ?? 100_000, duration: 7_500 }] });
    }
    if (url.pathname === '/v2/directions/driving-hgv' && req.method === 'POST') {
      state.calls.ors++;
      state.lastOrsAuth = req.headers.authorization;
      let raw = '';
      for await (const chunk of req) raw += chunk;
      state.lastOrsBody = JSON.parse(raw);
      if (req.headers.authorization !== 'cle-de-test') return send(403, { error: 'clé refusée' });
      return send(200, { routes: [{ summary: { distance: 201_800, duration: 9_000 } }] });
    }
    return send(404, {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ state, server, url: `http://127.0.0.1:${server.address().port}` })));
}

let admin, exploitation, compta, rh, parc, fake;
const estimate = (origin, destination, token = exploitation) => api('POST', '/routing/estimate', { token, body: { origin, destination } });
const calls = () => ({ ...fake.state.calls });

describe('kilomètres par itinéraire (OSRM)', () => {
  before(async () => {
    fake = await fakeServices();
    // Délai court pour que le test « trop lent » ne dure pas 5 secondes ; ORS_API_KEY vide : profil OSRM
    await startApi({ GEOCODER_URL: `${fake.url}/geocodage`, ROUTING_URL: fake.url, ORS_API_KEY: '', ROUTING_TIMEOUT_MS: '500' });
    [admin, exploitation, compta, rh, parc] = await Promise.all(['admin', 'exploitation', 'compta', 'rh', 'parc'].map(async (name) => (await login(`${name}@convoi.example`)).accessToken));
  });
  after(async () => {
    await stopApi();
    fake.server.close();
  });

  test('droits : exploitation, compta et administrateur seulement', async () => {
    for (const token of [rh, parc]) assert.equal((await estimate('Lyon', 'Dijon', token)).status, 403);
    assert.equal((await api('POST', '/routing/estimate', { body: { origin: 'Lyon', destination: 'Dijon' } })).status, 401);
    const driver = (await login('m.martin@convoi.example', { device: device(`km-${run}`) })).accessToken;
    assert.equal((await estimate('Lyon', 'Dijon', driver)).status, 403);
    for (const token of [exploitation, compta, admin]) assert.equal((await estimate('Lyon', 'Dijon', token)).status, 200);
  });

  test('validation : deux adresses obligatoires', async () => {
    for (const body of [{}, { origin: 'Lyon' }, { origin: '  ', destination: 'Dijon' }, { origin: 'Lyon', destination: 12 }, { origin: 'x'.repeat(301), destination: 'Dijon' }, { origin: 'Lyon', destination: 'Dijon', extra: 1 }]) {
      assert.equal((await api('POST', '/routing/estimate', { token: exploitation, body })).status, 400, JSON.stringify(body).slice(0, 60));
    }
  });

  test('cas nominal : km de l’aller arrondis, durée, adresses reconnues, péages non calculés', async () => {
    const before = calls();
    const res = ok(await estimate('Lyon', '12 rue des Entrepôts, Dijon'));
    assert.deepEqual(
      { ok: res.ok, km: res.km, durationMinutes: res.durationMinutes, cached: res.cached, tollsIncluded: res.tollsIncluded, from: res.from, to: res.to },
      { ok: true, km: 196, durationMinutes: 125, cached: false, tollsIncluded: false, from: 'Lyon', to: 'Dijon' },
    );
    assert.match(res.provider, /OSRM/);
    // « Lyon » a déjà été trouvée par les tests précédents : seule l'adresse de Dijon est demandée
    assert.deepEqual(calls(), { ...before, geocode: before.geocode + 1, route: before.route + 1 });
  });

  test('reprise du cache : même couple (casse, accents, espaces ignorés), aucun nouvel appel', async () => {
    ok(await estimate('Villefranche-sur-Saône', 'Dijon'));
    const before = calls();
    const again = ok(await estimate('  VILLEFRANCHE-SUR-SAÔNE ', 'dijon'));
    assert.deepEqual([again.ok, again.km, again.cached], [true, 100, true]);
    assert.deepEqual(calls(), before, 'aucun appel aux services externes');
    // Le trajet inverse est un autre couple (un seul calcul d'itinéraire), mais les adresses déjà trouvées ne sont pas redemandées
    const reverse = ok(await estimate('Dijon', 'Villefranche-sur-Saône'));
    assert.equal(reverse.cached, false);
    assert.deepEqual(calls(), { ...before, route: before.route + 1 });
  });

  test('adresse introuvable : message clair, pas d’erreur, aucun itinéraire demandé', async () => {
    const before = calls();
    const start = ok(await estimate('Zzzz Nulle Part', 'Dijon'));
    assert.equal(start.ok, false);
    assert.equal(start.reason, 'NOT_FOUND');
    assert.match(start.message, /Adresse de départ introuvable/);
    const end = ok(await estimate('Lyon', 'Rue inexistante'));
    assert.match(end.message, /Adresse d’arrivée introuvable/);
    const vague = ok(await estimate('Lyon', 'flou'));
    assert.equal(vague.reason, 'NOT_FOUND', 'correspondance trop incertaine');
    assert.equal(calls().route, before.route);
  });

  test('aucun itinéraire routier : réponse claire', async () => {
    fake.state.route = 'noroute';
    try {
      const res = ok(await estimate('Lyon', 'Villefranche-sur-Saône'));
      assert.deepEqual([res.ok, res.reason], [false, 'NO_ROUTE']);
    } finally {
      fake.state.route = 'ok';
    }
  });

  test('service d’adresses ou d’itinéraires en panne : réponse 200 avec saisie manuelle proposée, puis reprise sans cache d’échec', async () => {
    for (const [what, mode] of [['geocoder', 'down'], ['geocoder', 'garbage'], ['route', 'down']]) {
      fake.state[what] = mode;
      try {
        const res = ok(await estimate('Villeurbanne Lyon', 'Dijon Gare'));
        assert.deepEqual([res.ok, res.reason], [false, 'UNAVAILABLE'], `${what} ${mode}`);
        assert.match(res.message, /saisissez les km/);
      } finally {
        fake.state[what] = 'ok';
      }
    }
    // Les échecs ne sont pas gardés : dès que le service revient, le calcul aboutit
    const back = ok(await estimate('Villeurbanne Lyon', 'Dijon Gare'));
    assert.deepEqual([back.ok, back.cached], [true, false]);
  });

  test('délai dépassé : réponse rapide « trop long » et le formulaire reste utilisable', async () => {
    fake.state.delayMs = 1_500; // > 500 ms
    const started = Date.now();
    try {
      const res = ok(await estimate('Lyon', 'Une adresse jamais vue à Dijon'));
      assert.deepEqual([res.ok, res.reason], [false, 'TIMEOUT']);
      assert.match(res.message, /trop long/);
      assert.ok(Date.now() - started < 1_300, `réponse en ${Date.now() - started} ms`);
    } finally {
      fake.state.delayMs = 0;
    }
    assert.equal(ok(await estimate('Lyon', 'Une adresse jamais vue à Dijon')).ok, true);
  });

  test('protection des services publics : trop de calculs en une minute', async () => {
    const results = [];
    for (let i = 0; i < 40; i++) results.push(ok(await estimate(`Lyon rue numero ${i}`, `Dijon avenue numero ${i}`)));
    const busy = results.filter((r) => r.reason === 'BUSY');
    assert.ok(busy.length > 0 && results.filter((r) => r.ok).length > 0);
    assert.match(busy[0].message, /saisissez les km/);
    // Un couple déjà en cache reste servi
    assert.equal(ok(await estimate('Lyon', 'Dijon')).cached, true);
  });
});

describe('origine des km : « estimé par itinéraire » ou « saisi »', () => {
  let client, driverToken, driverId;
  const at = new Date(Date.now() + 86_400_000).toISOString();
  const mission = (extra = {}) => ({ clientId: client.id, pickupAddress: '1 rue A', pickupCity: 'Lyon', pickupAt: at, deliveryAddress: '2 rue B', deliveryCity: 'Dijon', deliveryAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), ...extra });

  before(async () => {
    await startApi();
    [exploitation, compta, rh] = await Promise.all(['exploitation', 'compta', 'rh'].map(async (name) => (await login(`${name}@convoi.example`)).accessToken));
    client = ok(await api('GET', '/clients', { token: compta }))[0];
    const email = `km.${run}@convoi.example`;
    const created = ok(await api('POST', '/drivers', { token: rh, body: { email, firstName: 'Km', lastName: 'Auto' } }), 201);
    driverId = created.driver.id;
    ok(await api('POST', '/auth/activate', { body: { email, code: created.activationCode, password: PASSWORD } }), 204);
    driverToken = (await login(email, { device: device(`km2-${run}`) })).accessToken;
  });
  after(stopApi);

  test('mission : l’origine suit les km envoyés', async () => {
    const created = ok(await api('POST', '/missions', { token: exploitation, body: mission({ plannedKm: 196, plannedKmSource: 'ROUTE' }) }), 201);
    assert.deepEqual([created.plannedKm, created.plannedKmSource], [196, 'ROUTE']);

    const untouched = ok(await api('PATCH', `/missions/${created.id}`, { token: exploitation, body: { goods: 'Palettes' } }));
    assert.equal(untouched.plannedKmSource, 'ROUTE', 'km non envoyés : origine inchangée');

    const typed = ok(await api('PATCH', `/missions/${created.id}`, { token: exploitation, body: { plannedKm: 210 } }));
    assert.deepEqual([typed.plannedKm, typed.plannedKmSource], [210, 'MANUAL'], 'des km envoyés sans précision sont saisis');

    const again = ok(await api('PATCH', `/missions/${created.id}/transport`, { token: compta, body: { plannedKm: 198, plannedKmSource: 'ROUTE' } }));
    assert.deepEqual([again.plannedKm, again.plannedKmSource], [198, 'ROUTE']);
    const cleared = ok(await api('PATCH', `/missions/${created.id}/transport`, { token: exploitation, body: { plannedKm: null } }));
    assert.deepEqual([cleared.plannedKm, cleared.plannedKmSource], [null, null]);

    assert.equal((await api('POST', '/missions', { token: exploitation, body: mission({ plannedKm: 5, plannedKmSource: 'DEVINE' }) })).status, 400);
    const none = ok(await api('POST', '/missions', { token: exploitation, body: mission() }), 201);
    assert.deepEqual([none.plannedKm, none.plannedKmSource], [null, null]);
  });

  test('l’origine des km reste au bureau : jamais renvoyée au conducteur', async () => {
    const created = ok(await api('POST', '/missions', { token: exploitation, body: mission({ driverId, plannedKm: 150, plannedKmSource: 'ROUTE' }) }), 201);
    const mine = ok(await api('GET', '/me/missions', { token: driverToken })).find((m) => m.id === created.id);
    assert.ok(mine);
    assert.equal('plannedKm' in mine || 'plannedKmSource' in mine, false);
  });

  test('calcul de trajet : l’origine des km est acceptée et validée', async () => {
    const truck = await prisma.truck.findFirstOrThrow({});
    const driver = await prisma.driver.findFirstOrThrow({});
    const body = (extra) => ({ origin: 'Lyon', destination: 'Dijon', truckId: truck.id, driverId: driver.id, returnMode: 'VIDE', outKm: 196, ...extra });
    assert.equal((await api('POST', '/cost/trip/compute', { token: compta, body: body({ outKmSource: 'DEVINE' }) })).status, 400);
    // Valide : le calcul va jusqu'à la vérification des fiches coûts (409 sans fiche, 200 avec)
    assert.ok([200, 409].includes((await api('POST', '/cost/trip/compute', { token: compta, body: body({ outKmSource: 'ROUTE' }) })).status));
  });
});

describe('OpenRouteService (poids lourd, clé dans l’environnement)', () => {
  before(async () => {
    fake = await fakeServices();
    await startApi({ GEOCODER_URL: `${fake.url}/geocodage/`, ORS_URL: fake.url, ORS_API_KEY: 'cle-de-test', ROUTING_URL: 'http://127.0.0.1:9' });
    exploitation = (await login('exploitation@convoi.example')).accessToken;
  });
  after(async () => {
    await stopApi();
    fake.server.close();
  });

  test('avec une clé, l’itinéraire poids lourd remplace OSRM ; la clé n’est jamais renvoyée', async () => {
    const res = ok(await estimate('Lyon', 'Dijon'));
    assert.deepEqual([res.ok, res.km, res.durationMinutes], [true, 202, 150]);
    assert.match(res.provider, /OpenRouteService/);
    assert.equal(fake.state.lastOrsAuth, 'cle-de-test');
    assert.deepEqual(fake.state.lastOrsBody.coordinates, [[PLACES.lyon.lon, PLACES.lyon.lat], [PLACES.dijon.lon, PLACES.dijon.lat]]);
    assert.equal(JSON.stringify(res).includes('cle-de-test'), false);
    assert.equal(fake.state.calls.route, 0, 'OSRM n’est pas appelé');
  });
});
