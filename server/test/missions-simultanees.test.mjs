// Missions : deux gestes au même instant, reprise d'une mission commencée, changement de client avec des lettres de voiture.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { form, newDriver as createDriver, officeTokens, ok } from './conducteur.mjs';
import { api, prisma, startApi, stopApi } from './helpers.mjs';

let tokens;
let clients;
const newDriver = (name, { working = true } = {}) => createDriver(tokens, name, { working });
const newMission = async (driverId, data = {}) => ok(await api('POST', '/missions', {
  token: tokens.exploitation,
  body: { clientId: clients[0].id, driverId, pickupAddress: '1 rue A', pickupCity: 'Lyon', pickupAt: new Date().toISOString(), deliveryAddress: '2 rue B', deliveryCity: 'Dijon', deliveryAt: new Date(Date.now() + 36e5).toISOString(), ...data },
}));
const step = (driver, mission, name) => api('POST', `/me/missions/${mission.id}/${name}`, { token: driver.token });
const assign = (mission, driverId) => api('POST', `/missions/${mission.id}/assign`, { token: tokens.exploitation, body: { driverId } });
const stored = (mission) => prisma.mission.findUniqueOrThrow({ where: { id: mission.id } });

before(async () => {
  await startApi();
  tokens = await officeTokens('exploitation', 'rh', 'parc');
  clients = await prisma.client.findMany({ where: { isActive: true }, take: 2 });
});
after(stopApi);

test('le bureau change le conducteur pendant que le premier démarre : un seul des deux gestes passe', async () => {
  const [marie, jean] = [await newDriver('marie'), await newDriver('jean', { working: false })];
  for (let i = 0; i < 20; i++) {
    const mission = await newMission(marie.id);
    const [started, moved] = await Promise.all([step(marie, mission, 'start'), assign(mission, jean.id)]);
    const { status, driverId, startedAt } = await stored(mission);
    const found = `démarrer ${started.status}, changer ${moved.status} : ${status} chez ${driverId === marie.id ? 'Marie' : 'Jean'}, début ${startedAt ? 'oui' : 'non'}`;
    assert.ok(['démarrer 200, changer 409 : IN_PROGRESS chez Marie, début oui', 'démarrer 404, changer 200 : PLANNED chez Jean, début non'].includes(found), found);
  }
});

test('livraison et annulation, ou deux livraisons, au même instant : la seconde est refusée', async () => {
  const paul = await newDriver('paul');
  for (let i = 0; i < 20; i++) {
    const mission = await newMission(paul.id);
    ok(await step(paul, mission, 'start'));
    const second = i % 2 ? step(paul, mission, 'deliver') : api('PATCH', `/missions/${mission.id}`, { token: tokens.exploitation, body: { status: 'CANCELLED' } });
    const answers = (await Promise.all([step(paul, mission, 'deliver'), second])).map((r) => r.status);
    assert.deepEqual([...answers].sort((a, b) => a - b), [200, 409], `tour ${i}`);
    const { status, deliveredAt } = await stored(mission);
    assert.deepEqual([status, deliveredAt !== null], answers[0] === 200 || i % 2 ? ['DELIVERED', true] : ['CANCELLED', false]);
  }
});

test('chargement groupé : conducteur changé depuis deux missions à la fois, sans blocage ni mélange', async () => {
  const [lea, noe, zoe] = [await newDriver('lea', { working: false }), await newDriver('noe', { working: false }), await newDriver('zoe', { working: false })];
  const missions = [await newMission(lea.id), await newMission(lea.id), await newMission(lea.id)];
  ok(await api('POST', '/load-groups', { token: tokens.exploitation, body: { missionIds: missions.map((m) => m.id) } }));
  for (let i = 0; i < 10; i++) {
    for (const answer of await Promise.all([assign(missions[0], noe.id), assign(missions[2], zoe.id), assign(missions[1], lea.id)])) ok(answer, 200);
    assert.equal(new Set((await Promise.all(missions.map(stored))).map((m) => m.driverId)).size, 1, 'toujours un seul conducteur');
  }
});

test('mission commencée : reprise par un autre conducteur une fois le premier arrêté, étapes gardées, km à vérifier', async () => {
  const [ana, luc] = [await newDriver('ana'), await newDriver('luc')];
  const mission = await newMission(ana.id, { plannedKm: 190 });
  for (const name of ['start', 'enroute', 'arrived', 'loaded']) ok(await step(ana, mission, name));
  const refused = await assign(mission, luc.id);
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /son conducteur est en service/);
  assert.equal((await assign(mission, null)).status, 409, 'jamais sans conducteur');

  const asked = await api('PATCH', `/drivers/${ana.id}`, { token: tokens.rh, body: { status: 'SUSPENDED' } });
  assert.deepEqual([asked.status, asked.body.code], [409, 'DRIVER_WORKING']);
  ok(await api('PATCH', `/drivers/${ana.id}`, { token: tokens.rh, body: { status: 'SUSPENDED', stopWork: true } }));
  const before = await stored(mission);
  assert.equal((await assign(mission, null)).status, 409);
  const taken = ok(await assign(mission, luc.id), 200);
  assert.deepEqual([taken.status, taken.driverId, taken.loadedAt], ['IN_PROGRESS', luc.id, before.loadedAt.toISOString()]);
  assert.ok(!('relayedAt' in ok(await api('GET', `/me/missions/${mission.id}`, { token: luc.token }))), 'donnée du bureau');

  // Luc roulait avant de reprendre la mission : ces km-là ne sont pas les siens
  const session = await prisma.dutySession.findFirstOrThrow({ where: { driverId: luc.id, status: 'ACTIVE' } });
  const now = Date.now();
  const at = (minutes) => new Date(now - minutes * 60_000);
  await prisma.mission.update({ where: { id: mission.id }, data: { startedAt: at(120), relayedAt: at(30) } });
  await prisma.gpsPosition.deleteMany({ where: { driverId: luc.id } });
  await prisma.gpsPosition.createMany({ data: Array.from({ length: 25 }, (_, i) => ({ driverId: luc.id, dutySessionId: session.id, latitude: 45.5 + i * 0.05, longitude: 4.8, recordedAt: at(120 - i * 5) })) });
  ok(await step(luc, mission, 'deliver'));
  const { actualKm, gpsPartialKm, truckId } = await stored(mission);
  assert.deepEqual([actualKm, truckId], [null, luc.truck.id]);
  assert.ok(gpsPartialKm > 25 && gpsPartialKm < 45, `${gpsPartialKm} km depuis la reprise, pas depuis le départ`);
});

test('changement de client : les lettres de voiture suivent et repassent « à affecter » ; refusé si l’une est facturée', async () => {
  const eva = await newDriver('eva', { working: false });
  const mission = await newMission(eva.id);
  const letter = (data) => prisma.waybill.create({ data: { driverId: eva.id, missionId: mission.id, clientId: clients[0].id, ...data } });
  const [waiting, assigned, discarded] = [await letter({}), await letter({}), await letter({ status: 'DISCARDED' })];
  ok(await api('POST', `/waybills/${assigned.id}/assign`, { token: tokens.exploitation, body: { clientId: clients[0].id, missionId: mission.id } }));
  const change = (clientId) => api('PATCH', `/missions/${mission.id}`, { token: tokens.exploitation, body: { clientId } });

  ok(await change(clients[1].id), 200);
  const after = await prisma.waybill.findMany({ where: { missionId: mission.id } });
  assert.deepEqual([waiting, assigned, discarded].map(({ id }) => after.find((w) => w.id === id)).map((w) => [w.clientId, w.status, w.assignedAt]), [
    [clients[1].id, 'TO_ASSIGN', null], [clients[1].id, 'TO_ASSIGN', null], [clients[1].id, 'DISCARDED', null],
  ]);
  assert.equal(await prisma.auditLog.count({ where: { entity: 'Waybill', entityId: waiting.id, action: 'UPDATE' } }), 1);

  await prisma.invoice.create({ data: { clientId: clients[1].id, lines: { create: { position: 1, designation: 'Transport', quantity: 1, unitPriceHt: 100, vatRate: 20, waybillId: assigned.id } } } });
  const refused = await change(clients[0].id);
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /déjà facturée/);
  assert.equal((await stored(mission)).clientId, clients[1].id);
});

test('lettre affectée pendant que la mission change de client : jamais deux clients différents, jamais de blocage', async () => {
  const max = await newDriver('max', { working: false });
  for (let i = 0; i < 15; i++) {
    const mission = await newMission(max.id);
    const waybill = await prisma.waybill.create({ data: { driverId: max.id, missionId: mission.id, clientId: clients[0].id } });
    const [linked, changed] = await Promise.all([
      api('POST', `/waybills/${waybill.id}/assign`, { token: tokens.exploitation, body: { clientId: clients[0].id, missionId: mission.id } }),
      api('PATCH', `/missions/${mission.id}`, { token: tokens.exploitation, body: { clientId: clients[1].id } }),
    ]);
    ok(changed, 200);
    ok(linked, 200, 400);
    const { clientId, status, mission: { clientId: missionClient } } = await prisma.waybill.findUniqueOrThrow({ where: { id: waybill.id }, include: { mission: true } });
    assert.deepEqual([clientId, status], [missionClient, 'TO_ASSIGN']);
  }
});

test('mission faite mais jamais déclarée livrée : le bureau la clôt à l’heure réelle, avec le camion et les km du service', async () => {
  const tom = await newDriver('tom');
  const mission = await newMission(tom.id, { plannedKm: 190 });
  const close = (deliveredAt, token = tokens.exploitation) => api('POST', `/missions/${mission.id}/delivered`, { token, body: { deliveredAt } });
  assert.equal((await close(new Date().toISOString())).status, 409, 'pas encore commencée');
  ok(await step(tom, mission, 'start'));
  const at = (minutes) => new Date(Date.now() - minutes * 60_000);
  await prisma.mission.update({ where: { id: mission.id }, data: { startedAt: at(180) } });
  const session = await prisma.dutySession.findFirstOrThrow({ where: { driverId: tom.id } });
  await prisma.dutySession.update({ where: { id: session.id }, data: { status: 'ENDED', startedAt: at(200), endedAt: at(20) } });

  assert.equal((await close(at(60).toISOString(), tokens.rh)).status, 403);
  assert.equal((await close(at(60).toISOString(), tom.token)).status, 403);
  assert.equal((await close(at(-60).toISOString())).status, 400, 'futur');
  assert.match((await close(at(181).toISOString())).body.message, /plus récente \(\d\d\/\d\d\/\d{4} à \d\d:\d\d\)/);
  const when = at(60).toISOString();
  const done = ok(await close(when), 200);
  assert.deepEqual([done.status, done.deliveredAt, done.truckId, done.actualKm], ['DELIVERED', when, tom.truck.id, null]);
  assert.equal((await close(when)).status, 409, 'une seule fois');
});

test('lettre envoyée pendant que le bureau touche à sa mission : aucun blocage, et toujours le client de la mission', async () => {
  const [lina, hugo] = [await newDriver('lina', { working: false }), await newDriver('hugo', { working: false })];
  const deadlocks = async () => (await prisma.$queryRaw`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()`)[0].n;
  const gestures = [
    (m) => assign(m, lina.id), // le même conducteur, déjà choisi dans la fenêtre
    (m) => assign(m, hugo.id),
    (m) => api('PATCH', `/missions/${m.id}`, { token: tokens.exploitation, body: { clientId: clients[1].id } }),
  ];
  const before = await deadlocks();
  for (let i = 0; i < 45; i++) {
    const mission = await newMission(lina.id);
    const [sent, moved] = await Promise.all([
      api('POST', '/me/waybills', { token: lina.token, form: form({ missionId: mission.id }, [['pages', 'page.jpg']]) }),
      new Promise((resolve) => setTimeout(resolve, (i % 5) * 3)).then(() => gestures[i % 3](mission)),
    ]);
    ok(moved, 200);
    ok(sent, ...(i % 3 === 1 ? [201, 404] : [201])); // confiée à un autre juste avant : elle n'est plus à Lina
    const { clientId } = await stored(mission);
    for (const waybill of await prisma.waybill.findMany({ where: { missionId: mission.id } })) assert.equal(waybill.clientId, clientId, `tour ${i}`);
  }
  await new Promise((resolve) => setTimeout(resolve, 1200)); // PostgreSQL publie ses compteurs une fois par seconde
  assert.equal(await deadlocks(), before);
});

test('lettre d’une mission annulée : à détacher, jamais rattachée à elle', async () => {
  const rose = await newDriver('rose', { working: false });
  const mission = await newMission(rose.id);
  const { id } = await prisma.waybill.create({ data: { driverId: rose.id, missionId: mission.id, clientId: clients[0].id } });
  ok(await api('PATCH', `/missions/${mission.id}`, { token: tokens.exploitation, body: { status: 'CANCELLED' } }));
  const link = (missionId) => api('POST', `/waybills/${id}/assign`, { token: tokens.exploitation, body: { clientId: clients[0].id, missionId } });
  const refused = await link(mission.id);
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /annulée/);
  ok(await link(null), 200, 201);
});

test('livraison déclarée au bureau sans km relevés, ou avant la reprise : « km à vérifier », jamais un silence', async () => {
  const [iris, marc] = [await newDriver('iris'), await newDriver('marco')];
  const at = (minutes) => new Date(Date.now() - minutes * 60_000);
  const close = (mission, minutes) => api('POST', `/missions/${mission.id}/delivered`, { token: tokens.exploitation, body: { deliveredAt: at(minutes).toISOString() } });
  const [alone, relayed] = [await newMission(iris.id, { plannedKm: 100 }), await newMission(iris.id, { plannedKm: 100 })];
  for (const mission of [alone, relayed]) {
    ok(await step(iris, mission, 'start'));
    await prisma.mission.update({ where: { id: mission.id }, data: { startedAt: at(180) } });
  }
  ok(await close(alone, 60));
  assert.deepEqual([(await stored(alone)).actualKm, (await stored(alone)).gpsPartialKm], [null, 0]);
  ok(await api('POST', '/me/duty/end', { token: iris.token }));
  ok(await assign(relayed, marc.id));
  ok(await close(relayed, 60));
  assert.deepEqual([(await stored(relayed)).actualKm, (await stored(relayed)).gpsPartialKm], [null, 0]);
});
