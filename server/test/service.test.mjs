// Affectations, démarrage du service, GPS et missions.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { checkDriverDocuments } from '../dist/common/driver-documents-check.js';
import { addDays, today } from '../dist/common/dates.js';
import { DEMO_SESSION_ID } from '../dist/modules/demo/trajet.js';
import { purgeOldPositions } from '../dist/modules/gps/purge.js';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const day = (days) => addDays(today(), days).toISOString().slice(0, 10);
const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], { type: 'image/png' });
const here = (at = new Date()) => ({ latitude: 45.764, longitude: 4.835, speedKmh: 50, recordedAt: at.toISOString() });
const pause = () => new Promise((resolve) => setTimeout(resolve, 30));

test('un document expiré ne bloque que si le blocage est activé, FIMO ou FCO suffit', () => {
  const documents = [
    { type: 'PERMIS_CE', expiresAt: addDays(today(), -1) },
    { type: 'FIMO_CQC', expiresAt: addDays(today(), -30) },
    { type: 'FCO', expiresAt: addDays(today(), 400) },
  ];
  const summary = (blocking) =>
    checkDriverDocuments(documents, blocking).map((c) => `${c.code}:${c.status}:${c.blocked}`);
  assert.deepEqual(summary([]).filter((s) => s.endsWith('true')), []);
  assert.deepEqual(summary(['PERMIS_CE', 'FIMO_CQC']), [
    'PERMIS_CE:EXPIRED:true',
    'CARTE_CONDUCTEUR:MISSING:false',
    'FIMO_FCO:VALID:false',
    'VISITE_MEDICALE:MISSING:false',
  ]);
});

describe('affectations, service et GPS', () => {
  let exploitation, admin, alice, bruno, chloe, diane, erin, brunoTablet, newTruck;
  let t1, t2, t3, r1, assignment;
  const period = { from: day(0), to: day(2) };

  const ok = (response, status = 201) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body;
  };

  before(async () => {
    await startApi();
    exploitation = (await login('exploitation@convoi.example')).accessToken;
    admin = (await login('admin@convoi.example')).accessToken;
    const parc = (await login('parc@convoi.example')).accessToken;

    const newDriver = async (name) => {
      const email = `${name}.${run}@convoi.example`;
      const body = { email, firstName: name, lastName: 'Service' };
      const { activationCode, driver } = ok(await api('POST', '/drivers', { token: exploitation, body }));
      await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } });
      const session = await login(email, { device: device(`tel-${name}-${run}`) });
      return { id: driver.id, email, token: session.accessToken };
    };
    [alice, bruno, chloe, diane, erin] = await Promise.all(['alice', 'bruno', 'chloe', 'diane', 'erin'].map(newDriver));
    brunoTablet = (await login(bruno.email, { device: device(`tab-bruno-${run}`) })).accessToken;

    const suffix = String(run).slice(-8);
    newTruck = async (n) =>
      ok(await api('POST', '/trucks', { token: parc, body: { code: `C${n}-${suffix}`, plate: `C${n}-${suffix}`, brand: 'DAF', model: 'XF' } }));
    [t1, t2, t3] = await Promise.all([1, 2, 3].map(newTruck));
    r1 = ok(await api('POST', '/trailers', { token: parc, body: { code: `S1-${suffix}`, plate: `S1-${suffix}`, kind: 'Tautliner' } }));
  });

  after(async () => {
    await prisma.appSetting.update({ where: { key: 'blockingDocuments' }, data: { value: [] } });
    await stopApi();
  });

  const choose = (driver, truck, extra = {}) =>
    api('POST', '/me/assignments', { token: driver.token, body: { ...period, truckId: truck.id, ...extra } });
  /** Le bureau libère le conducteur : une affectation qu'il a posée ne se remplace pas par un simple choix. */
  const release = async (driver) => {
    const { items } = ok(await api('GET', `/assignments?driverId=${driver.id}&pageSize=100`, { token: exploitation }), 200);
    for (const a of items.filter((a) => ['PLANNED', 'ACTIVE'].includes(a.status))) {
      await api('POST', `/assignments/${a.id}/end`, { token: exploitation });
    }
  };
  const force = (driver, truck, reason) =>
    api('POST', '/assignments/force', { token: exploitation, body: { ...period, driverId: driver.id, truckId: truck.id, reason } });
  const checks = async (driver) => ok(await api('GET', '/me/duty/checks', { token: driver.token }), 200);
  const send = (token, ...positions) => api('POST', '/me/positions', { token, body: { positions } });
  const start = (token) => api('POST', '/me/duty/start', { token, body: { latitude: 45.764, longitude: 4.835 } });

  async function inspect(driver, assignmentId, { without, mileage = '1000' } = {}) {
    const { checklists } = await checks(driver);
    const form = new FormData();
    const answers = checklists.truck.map(({ code }) => ({ code, ok: true }));
    const fields = { assignmentId, target: 'truck', mileageKm: mileage, fuelPercent: '75', checklist: JSON.stringify(answers) };
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    for (const key of ['signature', 'front', 'rear', 'left', 'right']) {
      if (key !== without) form.append(key, png(), `${key}.png`);
    }
    return api('POST', '/me/inspections', { token: driver.token, form });
  }

  const statuses = (results) => results.map((r) => r.status).sort();
  const bodies = (results) => JSON.stringify(results.map((r) => r.body));

  test('demandes simultanées pour le même camion : une seule passe, les autres sont refusées', async () => {
    // Plusieurs tours : un interblocage en base ne se produit pas à tous les coups
    for (const truck of [t3, ...(await Promise.all([5, 6, 7, 8].map(newTruck)))]) {
      const results = await Promise.all([alice, chloe, diane].map((driver) => choose(driver, truck)));
      assert.deepEqual(statuses(results), [201, 409, 409], bodies(results));
    }
  });

  test('démarrage et forçage simultanés : l’un des deux est refusé', async () => {
    const truck = await newTruck(4);
    const own = ok(await choose(diane, truck));
    ok(await inspect(diane, own.id));
    const results = await Promise.all([start(diane.token), force(alice, truck, 'Simultané')]);
    assert.deepEqual(statuses(results), [201, 409], bodies(results));
    if (results[0].status === 201) await api('POST', '/me/duty/end', { token: diane.token });
  });

  test('un véhicule pris ne peut pas être choisi ; seule l’exploitation force, avec un motif', async () => {
    await release(alice); // le test précédent l'a affectée par forçage
    const first = ok(await choose(alice, t1, { trailerId: r1.id }));

    const refused = await choose(bruno, t1);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.conflicts, undefined, 'le conducteur ne sait pas qui a le camion');
    const available = ok(await api('GET', `/me/available-vehicles?from=${period.from}&to=${period.to}`, { token: bruno.token }), 200);
    assert.ok(!available.trucks.some((t) => t.id === t1.id) && !available.trailers.some((t) => t.id === r1.id));

    const body = { ...period, driverId: bruno.id, truckId: t1.id };
    const conflict = await api('POST', '/assignments', { token: exploitation, body });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.conflicts[0].driver.id, alice.id);
    assert.equal((await force(bruno, t1, '   ')).status, 400);
    assert.equal((await api('POST', '/assignments/force', { token: bruno.token, body })).status, 403);

    assignment = ok(await force(bruno, t1, 'Panne du camion prévu'));
    assert.equal(assignment.forced, true);
    const old = ok(await api('GET', `/assignments/${first.id}`, { token: exploitation }), 200);
    assert.equal(old.status, 'ENDED');
    const logs = ok(await api('GET', `/audit-logs?entityId=${first.id}`, { token: admin }), 200);
    assert.ok(logs.items.some((log) => log.after?.motifForcage === 'Panne du camion prévu'));
  });

  test('l’affectation posée par le bureau prime : le conducteur ne peut pas la remplacer', async () => {
    const [mine, imposed, other] = await Promise.all([9, 10, 11].map(newTruck));
    // Un choix du conducteur reste remplaçable par un autre choix
    const chosen = ok(await choose(erin, mine));
    assert.equal(chosen.byOffice, false);
    ok(await choose(erin, imposed));

    // Le bureau pose une affectation : elle remplace celle du conducteur et se verrouille
    const body = { ...period, driverId: erin.id, truckId: mine.id };
    const office = ok(await api('POST', '/assignments', { token: exploitation, body }));
    assert.equal(office.byOffice, true);

    const refused = await choose(erin, other);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'ASSIGNMENT_LOCKED');
    assert.match(refused.body.message, /fixée par le bureau/);
    const current = ok(await api('GET', '/me/assignments/current', { token: erin.token }), 200);
    assert.equal(current.current.id, office.id, 'l’affectation du bureau est toujours en cours');
    // Une période qui commence après la sienne n'est pas concernée
    ok(await api('POST', '/me/assignments', { token: erin.token, body: { from: day(3), to: day(3), truckId: other.id } }));

    // Le bureau, lui, peut la changer ; une fois terminée, le conducteur choisit de nouveau
    ok(await api('POST', `/assignments/${office.id}/end`, { token: exploitation }), 200);
    ok(await choose(erin, other));
  });

  test('état des lieux obligatoire et signé avant de démarrer un autre camion', async () => {
    const blocked = await start(bruno.token);
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.message, /État des lieux obligatoire/);

    assert.equal((await inspect(bruno, assignment.id, { without: 'signature' })).status, 400);
    assert.equal((await inspect(bruno, assignment.id, { without: 'left' })).status, 400);
    assert.equal((await inspect(alice, assignment.id)).status, 404, 'affectation d’un autre conducteur');
    const inspection = ok(await inspect(bruno, assignment.id));
    assert.equal(inspection.photos.length, 4);

    const [photo] = inspection.photos;
    const read = async (token) => (await api('GET', `/files/${photo.fileId}`, { token })).status;
    assert.deepEqual(await Promise.all([exploitation, bruno.token, alice.token].map(read)), [200, 200, 403]);
  });

  test('pas de service sans position, sans GPS aucune trace', async () => {
    assert.equal((await send(bruno.token, here())).status, 409, 'hors service');
    assert.equal((await api('POST', '/me/duty/start', { token: bruno.token, body: {} })).status, 400);
    ok(await start(bruno.token));
    assert.equal((await start(brunoTablet)).status, 409, 'un seul service ouvert');
  });

  test('impossible de forcer le camion d’un conducteur en service', async () => {
    const res = await force(alice, t1, 'Essai');
    assert.equal(res.status, 409);
    assert.match(res.body.message, /en service/);
  });

  test('positions : seulement de l’appareil du service, hors pause, sans doublon', async () => {
    assert.equal((await send(brunoTablet, here())).status, 403);

    const point = here();
    assert.equal(ok(await send(bruno.token, point), 200).saved, 1);
    assert.equal(ok(await send(bruno.token, point), 200).saved, 0, 'renvoi du même lot');
    assert.equal(ok(await send(bruno.token, here(new Date(Date.now() - 3_600_000))), 200).ignored, 1);

    ok(await api('POST', '/me/duty/pause', { token: bruno.token }), 200);
    await pause();
    const duringPause = here();
    assert.equal(ok(await send(bruno.token, duringPause), 200).ignored, 1);
    await pause();
    ok(await api('POST', '/me/duty/resume', { token: bruno.token }), 200);
    assert.equal(ok(await send(bruno.token, duringPause), 200).ignored, 1, 'envoyé après la reprise');
    await pause();
    assert.equal(ok(await send(bruno.token, here()), 200).saved, 1);
  });

  test('GPS coupé : alerte à l’exploitation, fermée au retour du signal', async () => {
    const session = await prisma.dutySession.findFirstOrThrow({ where: { driverId: bruno.id, status: 'ACTIVE' } });
    const past = new Date(Date.now() - 600_000);
    await prisma.gpsPosition.deleteMany({ where: { dutySessionId: session.id } });
    await prisma.dutySession.update({ where: { id: session.id }, data: { startedAt: past, pausedAt: null, resumedAt: null, pauses: { deleteMany: {} } } });

    const onMap = async () =>
      ok(await api('GET', '/gps/live', { token: exploitation }), 200).find((d) => d.driver.id === bruno.id);
    const alerts = async () =>
      ok(await api('GET', `/alerts?driverId=${bruno.id}&type=GPS_LOST`, { token: exploitation }), 200).items;
    assert.equal((await onMap()).gpsLost, true);
    assert.equal((await alerts()).length, 1);

    ok(await send(bruno.token, here()), 200);
    assert.equal((await alerts()).length, 0);
    const logs = await prisma.auditLog.findMany({ where: { entity: 'Alert', after: { path: ['type'], equals: 'GPS_LOST' } } });
    assert.ok(logs.length >= 2, 'ouverture et fermeture sont journalisées');
    assert.doesNotMatch(JSON.stringify(logs), /latitude|longitude/, 'sans position dans le journal');
    const found = await onMap();
    assert.equal(found.gpsLost, false);
    assert.equal(found.position.latitude, 45.764);
    assert.equal(found.truck.code, t1.code);
  });

  test('positions : un point impossible (0, 0, hors d’Europe) est ignoré sans faire échouer le reste du lot', async () => {
    const t = Date.now();
    const lot = [
      here(new Date(t - 3000)),
      { ...here(new Date(t - 2000)), latitude: 0, longitude: 0 }, // GPS sans signal
      { ...here(new Date(t - 1500)), latitude: -33.9, longitude: 151.2 }, // Sydney
      { ...here(new Date(t - 1000)), latitude: 40.4, longitude: -3.7 }, // Madrid : dans la marge européenne
      { ...here(new Date(t - 500)), latitude: 66.5, longitude: 25.7 }, // Laponie : aussi
    ];
    const body = ok(await send(bruno.token, ...lot), 200);
    assert.deepEqual([body.received, body.saved, body.ignored], [5, 3, 2]);
    const kept = await prisma.gpsPosition.count({ where: { driverId: bruno.id, OR: [{ latitude: 0 }, { latitude: -33.9 }] } });
    assert.equal(kept, 0, 'rien du point refusé en base');
    // Des valeurs hors du globe restent refusées en bloc (validation du format)
    assert.equal((await send(bruno.token, here(), { ...here(), latitude: 91 })).status, 400);
  });

  test('la carte et les traces : exploitation et administrateur seulement', async () => {
    const roles = {};
    for (const name of ['rh', 'parc', 'compta']) roles[name] = (await login(`${name}@convoi.example`)).accessToken;
    for (const [name, token] of Object.entries({ ...roles, conducteur: bruno.token })) {
      assert.equal((await api('GET', '/gps/live', { token })).status, 403, `/gps/live : ${name}`);
      assert.equal((await api('GET', `/duty-sessions/${DEMO_SESSION_ID}/track`, { token })).status, 403, `trace : ${name}`);
    }
    for (const token of [exploitation, admin]) {
      assert.equal((await api('GET', '/gps/live', { token })).status, 200);
      assert.equal((await api('GET', `/duty-sessions/${DEMO_SESSION_ID}/track`, { token })).status, 200);
    }
    assert.equal((await api('GET', '/gps/live')).status, 401);
  });

  test('la carte montre le conducteur de démonstration, avec son trajet', async () => {
    const live = ok(await api('GET', '/gps/live', { token: exploitation }), 200);
    const demo = live.find((d) => d.sessionId === DEMO_SESSION_ID);
    const track = ok(await api('GET', `/duty-sessions/${demo.sessionId}/track`, { token: exploitation }), 200);
    assert.ok(track.positions.length > 100);
    assert.ok(demo.position.latitude > 46, 'parti de Lyon, en route vers Dijon');
  });

  test('les positions de plus de 60 jours sont purgées', async () => {
    const { id: dutySessionId, driverId } = await prisma.dutySession.findFirstOrThrow({ where: { driverId: bruno.id } });
    const old = (days) => ({ dutySessionId, driverId, latitude: 45, longitude: 4, recordedAt: addDays(new Date(), -days) });
    await prisma.gpsPosition.createMany({ data: [old(61), old(59)] });
    await purgeOldPositions(prisma);
    const left = await prisma.gpsPosition.findMany({ where: { dutySessionId, latitude: 45 } });
    assert.deepEqual(left.map((p) => Math.round((Date.now() - p.recordedAt) / 86_400_000)), [59]);
  });

  test('mission : visible de son conducteur seulement, démarrée et livrée en service', async () => {
    const [client] = ok(await api('GET', '/clients', { token: exploitation }), 200);
    const mission = ok(
      await api('POST', '/missions', {
        token: exploitation,
        body: {
          clientId: client.id,
          pickupAddress: '1 rue A', pickupCity: 'Lyon', pickupAt: `${day(0)}T08:00:00+01:00`,
          deliveryAddress: '2 rue B', deliveryCity: 'Dijon', deliveryAt: `${day(0)}T12:00:00+01:00`,
        },
      }),
    );
    assert.equal(mission.status, 'DRAFT');
    assert.match(mission.reference, /^M-\d{4}-\d{4}$/);
    ok(await api('POST', `/missions/${mission.id}/assign`, { token: exploitation, body: { driverId: bruno.id } }), 200);

    const step = (driver, action) => api('POST', `/me/missions/${mission.id}/${action}`, { token: driver.token });
    assert.equal((await api('GET', `/me/missions/${mission.id}`, { token: alice.token })).status, 404);
    assert.equal((await step(alice, 'start')).status, 404);
    assert.equal((await step(bruno, 'deliver')).status, 409, 'pas encore commencée');
    assert.equal(ok(await step(bruno, 'start'), 200).status, 'IN_PROGRESS');
    assert.equal(ok(await step(bruno, 'deliver'), 200).status, 'DELIVERED');
  });

  test('mission : en route, arrivé, chargé dans l\'ordre, horodatés ; contacts validés', async () => {
    const [client] = ok(await api('GET', '/clients', { token: exploitation }), 200);
    const body = {
      clientId: client.id,
      pickupAddress: '1 rue A', pickupCity: 'Lyon', pickupAt: `${day(0)}T08:00:00+01:00`,
      deliveryAddress: '2 rue B', deliveryCity: 'Dijon', deliveryAt: `${day(0)}T12:00:00+01:00`,
    };
    // Le numéro est contrôlé ; un contact valide est enregistré et visible du conducteur
    assert.equal((await api('POST', '/missions', { token: exploitation, body: { ...body, pickupContactPhone: 'appelez-moi' } })).status, 400);
    const mission = ok(await api('POST', '/missions', {
      token: exploitation,
      body: { ...body, driverId: bruno.id, pickupContactName: 'Mme Test', pickupContactPhone: '01 99 00 12 34', deliveryContactPhone: '+33 1 99 00 56 78' },
    }));
    const step = (driver, action) => api('POST', `/me/missions/${mission.id}/${action}`, { token: driver.token });
    const mine = async () => ok(await api('GET', `/me/missions/${mission.id}`, { token: bruno.token }), 200);
    assert.equal((await mine()).pickupContactPhone, '01 99 00 12 34');

    // Avant le démarrage, ou par un autre conducteur : refusé
    assert.equal((await step(bruno, 'enroute')).status, 409);
    assert.equal((await step(alice, 'enroute')).status, 404);
    ok(await step(bruno, 'start'), 200);

    // Dans l'ordre, une seule fois chacune, horodatées
    assert.equal((await step(bruno, 'arrived')).status, 409, 'pas encore en route');
    assert.equal((await step(bruno, 'loaded')).status, 409);
    const en = ok(await step(bruno, 'enroute'), 200);
    assert.ok(en.enRouteAt && !en.arrivedAt);
    assert.equal((await step(bruno, 'enroute')).status, 409, 'déjà enregistrée');
    assert.equal((await step(bruno, 'loaded')).status, 409, 'pas encore arrivé');
    assert.ok(ok(await step(bruno, 'arrived'), 200).arrivedAt);
    const loaded = ok(await step(bruno, 'loaded'), 200);
    assert.ok(loaded.loadedAt);
    assert.ok(new Date(loaded.enRouteAt) <= new Date(loaded.arrivedAt) && new Date(loaded.arrivedAt) <= new Date(loaded.loadedAt));

    // Service en pause : les étapes sont refusées, comme livrer
    ok(await api('POST', '/me/duty/pause', { token: bruno.token }), 200);
    assert.equal((await step(bruno, 'deliver')).status, 409);
    ok(await api('POST', '/me/duty/resume', { token: bruno.token }), 200);
    assert.equal(ok(await step(bruno, 'deliver'), 200).status, 'DELIVERED');
    assert.equal((await step(bruno, 'loaded')).status, 409, 'mission livrée');

    // Chaque étape est dans le journal, sans position
    const logs = await prisma.auditLog.findMany({ where: { entity: 'Mission', entityId: mission.id, action: 'UPDATE' } });
    assert.ok(logs.length >= 5);
    assert.ok(!JSON.stringify(logs).includes('latitude'));
  });

  test('après le service : plus de positions, et même camion sans nouvel état des lieux', async () => {
    assert.equal((await api('POST', '/me/duty/end', { token: bruno.token })).status, 204);
    assert.equal((await send(bruno.token, here())).status, 409);
    const same = await checks(bruno);
    assert.deepEqual([same.inspections.truck.required, same.canStart], [false, true]);

    ok(await api('PUT', '/settings/blockingDocuments', { token: admin, body: { types: ['PERMIS_CE'] } }), 200);
    const blocked = await start(bruno.token);
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.message, /Permis C\+E/);
    ok(await api('PUT', '/settings/blockingDocuments', { token: admin, body: { types: [] } }), 200);

    // Son affectation vient du bureau (forçage) : il faut qu'elle soit libérée avant un autre choix
    assert.equal((await choose(bruno, t2)).status, 409);
    await release(bruno);
    assignment = ok(await choose(bruno, t2));
    const other = await checks(bruno);
    assert.deepEqual([other.inspections.truck.required, other.canStart], [true, false]);
  });
});
