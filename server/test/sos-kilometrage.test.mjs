// Relevés kilométriques inhabituels et SOS.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { checkMileage } from '../dist/modules/inspections/mileage.js';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const day = (days) => addDays(today(), days).toISOString().slice(0, 10);
const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], { type: 'image/png' });
const ok = (response, status = 201) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

test('règle du kilométrage aux limites', () => {
  assert.throws(() => checkMileage(1000, 999, true), /inférieur/, 'même confirmé, jamais en dessous');
  assert.equal(checkMileage(1000, 1000), false);
  assert.equal(checkMileage(1000, 6000), false, '5 000 km pile : normal');
  assert.throws(() => checkMileage(1000, 6001), /inhabituel/);
  assert.equal(checkMileage(1000, 6001, true), true, 'confirmé : accepté et à signaler');
  assert.equal(checkMileage(0, 412_000), false, 'premier relevé du camion');
});

describe('kilométrage et SOS', () => {
  let exploitation, parc, rh, alice, bruno, truck, assignment;
  const suffix = String(run).slice(-8);

  before(async () => {
    await startApi();
    const office = async (name) => (await login(`${name}@convoi.example`)).accessToken;
    [exploitation, parc, rh] = [await office('exploitation'), await office('parc'), await office('rh')];
    const newDriver = async (name) => {
      const email = `${name}.sos.${run}@convoi.example`;
      const body = { email, firstName: name, lastName: 'Urgence' };
      const { activationCode, driver } = ok(await api('POST', '/drivers', { token: exploitation, body }));
      await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } });
      return { id: driver.id, token: (await login(email, { device: device(`sos-${name}-${run}`) })).accessToken };
    };
    [alice, bruno] = [await newDriver('alice'), await newDriver('bruno')];
    const body = { code: `K-${suffix}`, plate: `K-${suffix}`, brand: 'DAF', model: 'XF', mileageKm: 100_000 };
    truck = ok(await api('POST', '/trucks', { token: parc, body }));
    const period = { from: day(0), to: day(1), truckId: truck.id };
    assignment = ok(await api('POST', '/me/assignments', { token: alice.token, body: period }));
  });
  after(stopApi);

  async function inspect(mileageKm, extra = {}) {
    const { checklists } = ok(await api('GET', '/me/duty/checks', { token: alice.token }), 200);
    const form = new FormData();
    const checklist = JSON.stringify(checklists.truck.map(({ code }) => ({ code, ok: true })));
    for (const [key, value] of Object.entries({ assignmentId: assignment.id, target: 'truck', mileageKm, checklist, ...extra })) form.append(key, value);
    for (const key of ['signature', 'front', 'rear', 'left', 'right']) form.append(key, png(), `${key}.png`);
    return api('POST', '/me/inspections', { token: alice.token, form });
  }
  const mileage = async () => (await prisma.truck.findUniqueOrThrow({ where: { id: truck.id } })).mileageKm;
  const mileageAlerts = async (token = parc) =>
    ok(await api('GET', `/alerts?type=MILEAGE&truckId=${truck.id}`, { token }), 200).items;

  test('kilométrage : inférieur refusé, même confirmé ; inhabituel à confirmer ; rien n’est enregistré', async () => {
    const { assignment: current } = ok(await api('GET', '/me/duty/checks', { token: alice.token }), 200);
    assert.equal(current.truck.mileageKm, 100_000, 'l’application connaît le dernier relevé');

    assert.equal((await inspect(99_999, { mileageConfirmed: 'true' })).status, 400);
    const unusual = await inspect(1_000_001);
    assert.equal(unusual.status, 409);
    assert.deepEqual(
      [unusual.body.code, unusual.body.message, unusual.body.lastMileageKm],
      ['MILEAGE_UNUSUAL', 'Kilométrage inhabituel : vérifiez la saisie', 100_000],
    );
    assert.equal(await mileage(), 100_000);
    assert.equal(await prisma.inspection.count({ where: { truckId: truck.id } }), 0);
    assert.deepEqual(await mileageAlerts(), []);
  });

  test('kilométrage confirmé : accepté, alerte au parc, fermée quand il corrige', async () => {
    ok(await inspect(1_000_001, { mileageConfirmed: 'true' }));
    assert.equal(await mileage(), 1_000_001);
    const [alert, ...others] = await mileageAlerts();
    assert.equal(others.length, 0);
    assert.equal(alert.truck.id, truck.id);
    assert.match(alert.description, /alice Urgence a confirmé/);
    assert.equal((await api('GET', `/alerts/${alert.id}`, { token: rh })).status, 403);
    assert.equal((await api('POST', `/alerts/${alert.id}/close`, { token: exploitation, body: {} })).status, 403);

    // Modifier autre chose sur la fiche ne ferme pas l'alerte
    ok(await api('PATCH', `/trucks/${truck.id}`, { token: parc, body: { model: 'XG', mileageKm: 1_000_001 } }), 200);
    assert.equal((await mileageAlerts()).length, 1);
    ok(await api('PATCH', `/trucks/${truck.id}`, { token: parc, body: { mileageKm: 100_001 } }), 200);
    assert.deepEqual(await mileageAlerts(), []);

    // Relevé normal ensuite : accepté sans confirmation ni alerte
    ok(await inspect(100_500));
    assert.equal(await mileage(), 100_500);
    assert.deepEqual(await mileageAlerts(), []);
  });

  const sos = (driver, body) => api('POST', '/me/sos', { token: driver.token, body });
  const current = async (driver) => ok(await api('GET', '/me/sos/current', { token: driver.token }), 200).sos;
  const openSos = async (token) =>
    ok(await api('GET', '/alerts?type=SOS&pageSize=200', { token }), 200).items.filter((a) => [alice.id, bruno.id].includes(a.driverId));
  let call;

  test('SOS : possible hors service, sans photo, réservé aux conducteurs', async () => {
    const body = { nature: 'ACCIDENT', latitude: 45.764, longitude: 4.8357, requestId: randomUUID() };
    assert.equal((await api('POST', '/me/sos', { token: exploitation, body })).status, 403);
    assert.equal((await sos(alice, { ...body, nature: 'PEUR' })).status, 400);
    assert.equal((await sos(alice, { ...body, longitude: undefined })).status, 400);
    assert.equal((await sos(alice, { ...body, latitude: 120 })).status, 400);

    call = ok(await sos(alice, body));
    const again = ok(await sos(alice, body));
    assert.equal(again.id, call.id, 'demande renvoyée après une coupure : un seul SOS');
    const list = await openSos(exploitation);
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].sosNature, list[0].latitude, list[0].status], ['ACCIDENT', 45.764, 'OPEN']);
    assert.match(list[0].title, /SOS Accident — alice Urgence/);
    assert.deepEqual(await openSos(parc), []);

    const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: 'Alert', entityId: call.id, action: 'CREATE' } });
    assert.equal('latitude' in log.after, false, 'pas de position dans le journal');
  });

  test('SOS sans GPS : il part quand même, avec la dernière position du service', async () => {
    ok(await sos(bruno, { nature: 'MALAISE' }));
    const unknown = (await openSos(exploitation)).find((a) => a.driverId === bruno.id);
    assert.equal(unknown.latitude, null);
    assert.match(unknown.description, /appelez le conducteur/);

    ok(await api('POST', '/me/duty/start', { token: alice.token, body: { latitude: 45.1, longitude: 4.9 } }));
    const second = ok(await sos(alice, { nature: 'PANNE' }));
    const located = (await openSos(exploitation)).find((a) => a.id === second.id);
    assert.deepEqual([located.latitude, located.longitude], [45.1, 4.9]);
    assert.match(located.description, new RegExp(`K-${suffix}`));
    ok(await api('POST', `/alerts/${second.id}/close`, { token: exploitation, body: {} }), 200);
  });

  test('SOS : photos ajoutées ensuite, lues par l’exploitation seulement', async () => {
    const add = (driver, count, blob = png()) => {
      const form = new FormData();
      for (let i = 0; i < count; i++) form.append('photos', blob, `p${i}.png`);
      return api('POST', `/me/sos/${call.id}/photos`, { token: driver.token, form });
    };
    assert.equal((await add(alice, 0)).status, 400);
    assert.equal((await add(bruno, 1)).status, 404, 'SOS d’un autre conducteur');
    assert.equal((await add(alice, 1, new Blob(['texte']))).status, 400);
    assert.equal(ok(await add(alice, 2), 200).photos.length, 2);
    assert.equal((await add(alice, 9)).status, 400, '10 photos au plus');

    const { photos } = ok(await api('GET', `/alerts/${call.id}`, { token: exploitation }), 200);
    const read = async (token) => (await api('GET', `/files/${photos[0].id}`, { token })).status;
    assert.deepEqual(await Promise.all([exploitation, alice.token, bruno.token, parc, rh].map(read)), [200, 200, 403, 403, 403]);
  });

  test('liste du bureau : SOS en tête, même s’il est plus ancien ; le conducteur ne voit pas qui s’en occupe', async () => {
    const recent = await prisma.alert.create({ data: { type: 'GPS_LOST', title: 'GPS coupé — test', driverId: bruno.id } });
    const { items } = ok(await api('GET', '/alerts?urgent=true', { token: exploitation }), 200);
    const index = (id) => items.findIndex((a) => a.id === id);
    assert.ok(index(call.id) >= 0 && index(call.id) < index(recent.id));
    const [mine] = ok(await api('GET', '/me/alerts', { token: alice.token }), 200).filter((a) => a.id === call.id);
    assert.ok(!('handledById' in mine) && !('resolutionNote' in mine));
    await prisma.alert.delete({ where: { id: recent.id } });
  });

  test('SOS : prise en charge puis clôture par l’exploitation, suivies par le conducteur', async () => {
    assert.equal((await api('POST', `/alerts/${call.id}/take`, { token: parc })).status, 403);
    ok(await api('POST', `/alerts/${call.id}/take`, { token: exploitation }), 200);
    const seen = await current(alice);
    assert.deepEqual([seen.id, seen.status], [call.id, 'IN_PROGRESS']);
    ok(await api('POST', `/alerts/${call.id}/close`, { token: exploitation, body: { note: 'Dépanneuse envoyée' } }), 200);
    assert.equal(await current(alice), null);

    const closed = ok(await api('GET', '/alerts?urgent=true&status=CLOSED', { token: exploitation }), 200).items;
    const found = closed.find((a) => a.id === call.id);
    assert.deepEqual([found.resolutionNote, found.handledBy.lastName], ['Dépanneuse envoyée', 'Bernard']);
    assert.ok(closed.every((a) => ['SOS', 'GPS_LOST'].includes(a.type)));
    assert.deepEqual(ok(await api('GET', '/alerts?urgent=true', { token: parc }), 200).items, [], 'rien d’urgent pour le parc');
    const form = new FormData();
    form.append('photos', png(), 'p.png');
    assert.equal((await api('POST', `/me/sos/${call.id}/photos`, { token: alice.token, form })).status, 409);
  });
});
