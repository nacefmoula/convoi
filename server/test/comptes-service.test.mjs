// Comptes et service : statut du conducteur, pauses, gestes envoyés en retard, entrées anormales, droits sur les contrats de location.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { networkOf } from '../dist/common/network.js';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const day = (days) => addDays(today(), days).toISOString().slice(0, 10);
const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

test('réseau d’une adresse : entière en IPv4, préfixe /64 en IPv6', () => {
  assert.equal(networkOf('82.64.1.2'), '82.64.1.2');
  assert.equal(networkOf('::ffff:82.64.1.2'), '82.64.1.2');
  assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(networkOf('2001:0DB8:0:0:ffff::9'), '2001:db8:0:0::/64');
  assert.notEqual(networkOf('2001:db8:0:1::1'), networkOf('2001:db8:0:2::1'));
  assert.equal(networkOf(null), 'inconnu');
});

describe('comptes et service', () => {
  let admin, exploitation, rh, parc, compta;
  const ok = (response, status = 201) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body;
  };
  let count = 0;

  /** Conducteur neuf, avec son camion affecté par le bureau ; l'état des lieux est posé en base (essayé ailleurs). */
  async function newDriver(name, { truck = true } = {}) {
    const n = ++count;
    const email = `${name}.${run}@convoi.example`;
    const { activationCode, driver } = ok(await api('POST', '/drivers', { token: exploitation, body: { email, firstName: name, lastName: 'Essai' } }));
    await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } });
    const token = (await login(email, { device: device(`${name}-${run}`) })).accessToken;
    const found = { id: driver.id, userId: driver.userId, email, token };
    if (truck) {
      const code = `P${n}-${String(run).slice(-7)}`;
      found.truck = ok(await api('POST', '/trucks', { token: parc, body: { code, plate: code, brand: 'DAF', model: 'XF' } }));
      found.assignment = ok(await api('POST', '/assignments', { token: exploitation, body: { from: day(0), to: day(5), driverId: driver.id, truckId: found.truck.id } }));
      await prisma.inspection.create({ data: { driverId: driver.id, assignmentId: found.assignment.id, truckId: found.truck.id, type: 'DEPARTURE', signedAt: new Date(), checklist: [] } });
    }
    return found;
  }
  const step = (driver, name, body) => api('POST', `/me/duty/${name}`, { token: driver.token, body });
  const start = async (driver) => ok(await step(driver, 'start', { latitude: 45.764, longitude: 4.835 })).session;
  const send = async (driver, ...times) =>
    ok(await api('POST', '/me/positions', { token: driver.token, body: { positions: times.map((at) => ({ latitude: 45.764, longitude: 4.835, recordedAt: new Date(at).toISOString() })) } }), 200);

  before(async () => {
    await startApi();
    [admin, exploitation, rh, parc, compta] = await Promise.all(
      ['admin', 'exploitation', 'rh', 'parc', 'compta'].map(async (name) => (await login(`${name}@convoi.example`)).accessToken),
    );
  });
  after(stopApi);

  test('le compte d’un conducteur suspendu ne se rouvre pas sans sa fiche', async () => {
    const driver = await newDriver('nadia', { truck: false });
    ok(await api('PATCH', `/drivers/${driver.id}`, { token: rh, body: { status: 'SUSPENDED' } }), 200);
    const refused = await api('PATCH', `/users/${driver.userId}`, { token: admin, body: { isActive: true } });
    assert.equal(refused.status, 409);
    assert.match(refused.body.message, /suspendu ou sorti/);
    // Deuxième barrière : même un compte rouvert en base ne se connecte pas
    await prisma.user.update({ where: { id: driver.userId }, data: { isActive: true } });
    const attempt = () => api('POST', '/auth/login', { body: { email: driver.email, password: PASSWORD, device: device(`nadia-${run}`) } });
    assert.equal((await attempt()).status, 401);
    ok(await api('PATCH', `/drivers/${driver.id}`, { token: rh, body: { status: 'ACTIVE' } }), 200);
    assert.equal((await attempt()).status, 200);
  });

  test('conducteur sorti en plein service : confirmation, puis service et affectations arrêtés, camion libre', async () => {
    const driver = await newDriver('oscar');
    await start(driver);
    const leave = (extra) => api('PATCH', `/drivers/${driver.id}`, { token: rh, body: { status: 'LEFT', ...extra } });
    const asked = await leave();
    assert.equal(asked.status, 409);
    assert.equal(asked.body.code, 'DRIVER_WORKING');
    assert.match(asked.body.message, new RegExp(`en service avec le camion ${driver.truck.code}`));
    assert.equal((await prisma.driver.findUnique({ where: { id: driver.id } })).status, 'ACTIVE', 'rien n’a changé');

    ok(await leave({ stopWork: true }), 200);
    const session = await prisma.dutySession.findFirst({ where: { driverId: driver.id } });
    assert.equal(session.status, 'ENDED');
    assert.ok(session.endedAt);
    assert.equal((await prisma.assignment.findUnique({ where: { id: driver.assignment.id } })).status, 'ENDED');
    const logs = await prisma.auditLog.findMany({ where: { entityId: { in: [session.id, driver.assignment.id] }, action: 'UPDATE' } });
    assert.ok(logs.some((l) => l.entity === 'DutySession' && l.userId) && logs.some((l) => l.entity === 'Assignment' && l.userId), 'écrit au nom du bureau');
    // Le camion peut servir tout de suite à quelqu'un d'autre
    const other = await newDriver('paula', { truck: false });
    ok(await api('POST', '/assignments', { token: exploitation, body: { from: day(0), to: day(1), driverId: other.id, truckId: driver.truck.id } }));
  });

  test('conducteur sans service ni affectation : aucune confirmation demandée', async () => {
    const driver = await newDriver('quentin', { truck: false });
    ok(await api('PATCH', `/drivers/${driver.id}`, { token: rh, body: { status: 'LEFT' } }), 200);
  });

  test('pause et fin de service au même instant : le service finit toujours terminé', async () => {
    const driver = await newDriver('rosa');
    for (let i = 0; i < 15; i++) {
      const { id } = await start(driver);
      const [, ended] = await Promise.all([step(driver, 'pause'), step(driver, 'end')]);
      assert.equal(ended.status, 204);
      const session = await prisma.dutySession.findUnique({ where: { id }, include: { pauses: true } });
      assert.equal(session.status, 'ENDED', `essai ${i}`);
      assert.ok(session.pauses.every((p) => p.endedAt), 'aucune pause laissée ouverte');
    }
  });

  test('une position prise pendant une pause est refusée, même après une deuxième pause', async () => {
    const driver = await newDriver('samir');
    const { id } = await start(driver);
    ok(await step(driver, 'pause'), 200);
    await wait();
    const first = Date.now();
    await wait();
    ok(await step(driver, 'resume'), 200);
    await wait();
    const driving = Date.now();
    await wait();
    ok(await step(driver, 'pause'), 200);
    await wait();
    const second = Date.now();
    await wait();
    ok(await step(driver, 'resume'), 200);
    const { saved, ignored } = await send(driver, first, driving, second);
    assert.deepEqual([saved, ignored], [1, 2]);
    assert.equal(await prisma.dutyPause.count({ where: { dutySessionId: id, endedAt: { not: null } } }), 2);
    assert.equal((await step(driver, 'end')).status, 204);
  });

  test('gestes faits sans réseau : l’heure réelle est gardée, les positions prises après sont effacées', async () => {
    const driver = await newDriver('tania');
    const { id } = await start(driver);
    const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
    const { startedAt } = await prisma.dutySession.update({ where: { id }, data: { startedAt: ago(60) } });
    await send(driver, ago(50), ago(35));
    ok(await step(driver, 'pause', { at: ago(40).toISOString() }), 200);
    const read = () => prisma.dutySession.findUnique({ where: { id }, include: { pauses: true, positions: true } });
    let session = await read();
    assert.ok(Math.abs(session.pausedAt - ago(40)) < 5_000);
    assert.ok(!session.positions.some((p) => p.recordedAt > session.pausedAt), 'aucune position après le début de la pause');
    // Une heure impossible n'est jamais refusée : elle est ramenée entre le dernier geste et maintenant
    ok(await step(driver, 'resume', { at: ago(300).toISOString() }), 200);
    session = await read();
    assert.equal(session.resumedAt.getTime(), session.pausedAt.getTime());
    assert.equal((await step(driver, 'end', { at: new Date(Date.now() + 86_400_000).toISOString() })).status, 204);
    session = await read();
    assert.ok(session.endedAt <= new Date() && session.endedAt > startedAt);
    assert.equal((await step(driver, 'end', { at: 'hier' })).status, 400);
  });

  test('page gigantesque ou caractère nul : 400, jamais 500', async () => {
    for (const path of ['/drivers?page=99999999999999999999', '/drivers?q=a%00b', '/invoices?page=9007199254740993', '/missions?q=%00']) {
      assert.equal((await api('GET', path, { token: admin })).status, 400, path);
    }
    const body = { name: 'Client\0', siret: '' };
    assert.equal((await api('POST', '/clients', { token: compta, body })).status, 400);
  });

  test('contrat de location : lu par le parc et la compta, jamais par l’exploitation', async () => {
    const code = `L-${String(run).slice(-7)}`;
    const truck = ok(await api('POST', '/trucks', { token: parc, body: { code, plate: code, brand: 'DAF', model: 'XF' } }));
    const add = async (type) => {
      const form = new FormData();
      form.append('type', type);
      form.append('file', new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }), 'contrat.pdf');
      return ok(await api('POST', `/trucks/${truck.id}/documents`, { token: parc, form }));
    };
    const lease = await add('CONTRAT_LOCATION');
    const card = await add('CARTE_GRISE');
    const file = async (token, { fileId }) => (await api('GET', `/files/${fileId}`, { token })).status;
    assert.deepEqual(await Promise.all([parc, compta, exploitation, rh].map((t) => file(t, lease))), [200, 200, 403, 403]);
    assert.deepEqual(await Promise.all([parc, compta, exploitation, rh].map((t) => file(t, card))), [200, 403, 200, 403]);

    const types = async (token, path) => ok(await api('GET', path, { token }), 200).map((d) => d.type).sort();
    assert.deepEqual(await types(exploitation, `/trucks/${truck.id}/documents`), ['CARTE_GRISE']);
    assert.deepEqual(await types(parc, `/trucks/${truck.id}/documents`), ['CARTE_GRISE', 'CONTRAT_LOCATION']);
    assert.deepEqual(await types(compta, `/leases/vehicle/truck/${truck.id}/documents`), ['CONTRAT_LOCATION']);
    assert.equal((await api('GET', `/leases/vehicle/truck/${truck.id}/documents`, { token: exploitation })).status, 403);
    assert.ok(!ok(await api('GET', `/trucks/${truck.id}`, { token: exploitation }), 200).documents.some((d) => d.type === 'CONTRAT_LOCATION'));
  });
});
