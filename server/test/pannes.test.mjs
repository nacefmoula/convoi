// Pannes et maintenance : véhicule immobilisé, traitement par le parc, remise en service.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const day = (days) => addDays(today(), days).toISOString().slice(0, 10);
const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], { type: 'image/png' });
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

describe('pannes et maintenance', () => {
  let parc, exploitation, rh, alice, bruno, truck, trailer;
  const suffix = String(run).slice(-7);

  before(async () => {
    await startApi();
    const office = async (name) => (await login(`${name}@convoi.example`)).accessToken;
    [parc, exploitation, rh] = [await office('parc'), await office('exploitation'), await office('rh')];
    const newDriver = async (name) => {
      const email = `${name}.panne.${run}@convoi.example`;
      const { activationCode, driver } = ok(await api('POST', '/drivers', { token: exploitation, body: { email, firstName: name, lastName: 'Panne' } }), 201);
      await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } });
      return { id: driver.id, token: (await login(email, { device: device(`pa-${name}-${run}`) })).accessToken };
    };
    [alice, bruno] = [await newDriver('alice'), await newDriver('bruno')];
    truck = ok(await api('POST', '/trucks', { token: parc, body: { code: `P-${suffix}`, plate: `P-${suffix}`, brand: 'DAF', model: 'XF' } }), 201);
    trailer = ok(await api('POST', '/trailers', { token: parc, body: { code: `Q-${suffix}`, plate: `Q-${suffix}`, kind: 'Benne' } }), 201);
    ok(await api('POST', '/me/assignments', { token: alice.token, body: { from: day(0), to: day(1), truckId: truck.id, trailerId: trailer.id } }), 201);
  });
  after(stopApi);

  const declare = (fields = {}, photos = 0, token = alice.token) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ target: 'truck', category: 'MOTEUR', description: 'Voyant moteur allumé', ...fields })) form.append(key, value);
    for (let i = 0; i < photos; i++) form.append('photos', png(), `p${i}.png`);
    return api('POST', '/me/breakdowns', { token, form });
  };
  const status = async () => (await prisma.truck.findUniqueOrThrow({ where: { id: truck.id } })).status;
  const act = (path, body, token = parc) => api('POST', path, { token, body });
  const alerts = async (token = parc) => ok(await api('GET', `/alerts?truckId=${truck.id}`, { token })).items;
  let light, brakes;

  test('déclaration : véhicule affecté seulement, catégorie et description obligatoires', async () => {
    assert.equal((await declare({}, 0, bruno.token)).status, 409, 'sans affectation');
    assert.equal((await declare({ category: 'RADIO' })).status, 400);
    assert.equal((await declare({ description: '' })).status, 400);
    assert.equal((await declare({}, 7)).status, 400, '6 photos au plus');

    light = ok(await declare({ category: 'ECLAIRAGE', description: 'Feu stop gauche', immobilized: 'false' }, 2), 201).breakdowns[0];
    assert.ok(!('handledById' in light));
    assert.equal(await status(), 'AVAILABLE', 'sans la case, le camion reste disponible');
    const [alert] = await alerts();
    assert.equal(alert.type, 'BREAKDOWN');
    assert.equal((await act(`/alerts/${alert.id}/close`, {})).status, 409, 'l’alerte suit la panne');
    assert.equal((await alerts(exploitation)).length, 1, 'visible de l’exploitation');
    assert.equal((await alerts(rh)).length, 0);
  });

  test('« véhicule immobilisé » : le camion passe en Immobilisé et ne peut plus démarrer ni être choisi', async () => {
    const requestId = randomUUID();
    await Promise.all([1, 2].map(() => declare({ category: 'FREINS', description: 'Perte de pression', immobilized: 'true', requestId })));
    const { breakdowns } = ok(await declare({ category: 'FREINS', description: 'Perte de pression', immobilized: 'true', requestId }), 201);
    assert.equal(breakdowns.length, 2, 'renvoyée trois fois, créée une seule');
    brakes = breakdowns.find((b) => b.category === 'FREINS');
    assert.equal(await status(), 'IMMOBILIZED');
    const { canStart, blockers } = ok(await api('GET', '/me/duty/checks', { token: alice.token }));
    assert.equal(canStart, false);
    assert.ok(blockers.some((b) => b.includes('indisponible')));
    const { trucks } = ok(await api('GET', `/me/available-vehicles?from=${day(2)}&to=${day(3)}`, { token: bruno.token }));
    assert.ok(!trucks.some((t) => t.id === truck.id));
    assert.ok((await alerts()).some((a) => a.title.startsWith('Véhicule immobilisé')));
  });

  test('le parc seul traite ; photos lisibles par le parc, l’exploitation et le conducteur', async () => {
    assert.equal((await act(`/breakdowns/${brakes.id}/take`, undefined, exploitation)).status, 403);
    assert.equal((await api('GET', '/breakdowns', { token: rh })).status, 403);
    assert.equal((await api('GET', '/breakdowns', { token: alice.token })).status, 403);
    const { items } = ok(await api('GET', `/breakdowns?status=OPEN&truckId=${truck.id}`, { token: exploitation }));
    assert.deepEqual(items.map((b) => b.id), [brakes.id, light.id], 'véhicule arrêté en tête');
    const [photo] = items[1].photos;
    const read = async (token) => (await api('GET', `/files/${photo.id}`, { token })).status;
    assert.deepEqual(await Promise.all([parc, exploitation, alice.token, bruno.token, rh].map(read)), [200, 200, 200, 403, 403]);

    ok(await act(`/breakdowns/${brakes.id}/take`));
    const mine = ok(await api('GET', '/me/repairs', { token: alice.token })).breakdowns.find((b) => b.id === brakes.id);
    assert.equal(mine.status, 'IN_PROGRESS');
    assert.equal((await alerts()).find((a) => a.title.startsWith('Véhicule')).status, 'IN_PROGRESS', 'l’alerte avance avec la panne');
  });

  test('remise en service : décidée à la clôture, refusée s’il reste une panne immobilisante', async () => {
    const second = ok(await declare({ category: 'PNEU', description: 'Pneu éclaté', immobilized: 'true' }), 201).breakdowns.find((b) => b.category === 'PNEU');
    assert.equal((await api('PATCH', `/trucks/${truck.id}`, { token: parc, body: { status: 'AVAILABLE' } })).status, 409, 'pas non plus par la fiche du camion');
    const close = (id, body) => act(`/breakdowns/${id}/close`, body);
    assert.equal((await close(brakes.id, { vehicleStatus: 'AVAILABLE' })).status, 400, 'dire ce qui a été fait');
    assert.equal((await close(brakes.id, { resolution: 'Flexible remplacé' })).status, 400, 'dire si le véhicule repart');
    assert.equal((await close(brakes.id, { resolution: 'Flexible remplacé', vehicleStatus: 'AVAILABLE' })).status, 409);
    ok(await close(brakes.id, { resolution: 'Flexible remplacé', vehicleStatus: 'IN_MAINTENANCE' }));
    assert.equal(await status(), 'IN_MAINTENANCE');
    ok(await close(second.id, { resolution: 'Pneu changé', vehicleStatus: 'AVAILABLE' }));
    assert.equal(await status(), 'AVAILABLE');
    assert.equal((await close(second.id, { resolution: 'Encore' })).status, 409);
    assert.equal((await close(light.id, { resolution: 'Ampoule', vehicleStatus: 'IMMOBILIZED' })).status, 400, 'panne sans immobilisation');
    ok(await close(light.id, { resolution: 'Ampoule changée' }));
    assert.deepEqual(await alerts(), []);
    const seen = ok(await api('GET', '/me/repairs', { token: alice.token })).breakdowns.find((b) => b.id === light.id);
    assert.equal(seen.resolution, 'Ampoule changée');
    const logs = await prisma.auditLog.count({ where: { entity: 'Truck', entityId: truck.id, action: 'UPDATE' } });
    assert.equal(logs, 3, 'immobilisé, en maintenance, disponible : chaque changement est journalisé');
  });

  test('demande de maintenance : du conducteur avec alerte, ou du parc à la suite d’une panne', async () => {
    const ask = (body, token = alice.token) => api('POST', '/me/maintenance-requests', { token, body });
    assert.equal((await ask({ target: 'trailer', description: '' })).status, 400);
    const [request] = ok(await ask({ target: 'trailer', description: 'Bâche déchirée' }), 201).requests;
    assert.equal(request.trailer.code, trailer.code);
    const open = () => prisma.alert.findFirstOrThrow({ where: { maintenanceRequestId: request.id } });
    assert.equal((await open()).type, 'MAINTENANCE_REQUEST');
    ok(await act(`/maintenance-requests/${request.id}/take`));
    ok(await act(`/maintenance-requests/${request.id}/close`, { resolution: 'Bâche réparée' }));
    assert.equal((await open()).status, 'CLOSED');
    assert.equal((await act(`/maintenance-requests/${request.id}/take`)).status, 409);

    const create = (body, token = parc) => act('/maintenance-requests', { description: 'Vidange', ...body }, token);
    assert.equal((await create({})).status, 400);
    assert.equal((await create({ truckId: truck.id, trailerId: trailer.id })).status, 400);
    assert.equal((await create({ truckId: truck.id }, exploitation)).status, 403);
    assert.equal((await create({ trailerId: trailer.id, breakdownId: brakes.id })).status, 400, 'panne d’un autre véhicule');
    const made = ok(await create({ truckId: truck.id, breakdownId: brakes.id }), 201);
    assert.equal(made.breakdown.category, 'FREINS');
    assert.equal(await prisma.alert.count({ where: { maintenanceRequestId: made.id } }), 0);
  });
});
