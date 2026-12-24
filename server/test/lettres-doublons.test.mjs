// Lettres de voiture en double : ce qui est signalé, ce que le bureau peut écarter. Charges identiques envoyées au même instant.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { textKey } from '../dist/common/text-key.js';
import { api, login, prisma, run, startApi, stopApi } from './helpers.mjs';

describe('lettres de voiture en double', () => {
  let exploitation, compta, client, driverId, otherDriverId;
  const ok = (response, status = 200) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body;
  };
  const get = async (path, token = exploitation) => ok(await api('GET', path, { token }));
  const act = (id, action, body, token = exploitation) => api('POST', `/waybills/${id}/${action}`, { token, body });
  let n = 0;
  const mission = () => prisma.mission.create({
    data: { reference: `LD-${run}-${++n}`, clientId: client.id, driverId, status: 'IN_PROGRESS', pickupAddress: 'a', pickupCity: 'Lyon', deliveryAddress: 'b', deliveryCity: 'Dijon', pickupAt: new Date(), deliveryAt: new Date() },
  });
  /** Lettre reçue il y a `hours` heures. Chaque essai part d'un jour différent, pour ne pas se mélanger aux autres. */
  const letter = (hours, { number, ...data } = {}) =>
    prisma.waybill.create({ data: { driverId, clientId: client.id, number, numberKey: textKey(number) || null, scannedAt: new Date(Date.now() - hours * 3_600_000), ...data } });
  const twins = async ({ id }) => (await get(`/waybills/${id}`)).twins.map((t) => t.id);

  before(async () => {
    await startApi();
    [exploitation, compta] = await Promise.all(['exploitation', 'compta'].map(async (name) => (await login(`${name}@convoi.example`)).accessToken));
    client = ok(await api('POST', '/clients', { token: compta, body: { name: `Client doublons ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' } }), 201);
    const newDriver = (name) => prisma.user.create({ data: { email: `${name}.${run}@exemple.fr`, firstName: name, lastName: 'Doublon', role: 'CONDUCTEUR', driver: { create: {} } }, include: { driver: true } });
    [driverId, otherDriverId] = (await Promise.all(['ana', 'boris'].map(newDriver))).map((u) => u.driver.id);
  });
  after(stopApi);

  test('même numéro tapé autrement : signalé ; numéros différents : non', async () => {
    const [a, b, c] = [await letter(100, { number: 'LV-12 34' }), await letter(90, { number: 'lv1234' }), await letter(99.5, { number: 'LV-1235' })];
    assert.deepEqual(await twins(a), [b.id]);
    assert.deepEqual(await twins(c), []);
  });

  test('sans numéro ni mission : signalé à moins de deux heures, même si une seule porte une mission', async () => {
    const { id: missionId } = await mission();
    const [a, b, late] = [await letter(200), await letter(199, { missionId }), await letter(190)];
    assert.deepEqual([await twins(a), await twins(b), await twins(late)], [[b.id], [a.id], []]);
    const other = await letter(199.5, { driverId: otherDriverId });
    assert.deepEqual(await twins(other), [], 'un autre conducteur');
    const [x, y] = [await letter(300, { clientHint: 'Durand' }), await letter(299.5, { clientHint: 'Martin & fils' })];
    assert.deepEqual([await twins(x), await twins(y)], [[], []], 'deux clients différents');
  });

  test('même mission, rescannée le lendemain : signalée', async () => {
    const { id: missionId } = await mission();
    const [a, b] = [await letter(400, { missionId }), await letter(376, { missionId, number: 'N7' })];
    assert.deepEqual(await twins(a), [b.id]);
  });

  test('trois vraies lettres d’une même mission : un clic suffit, une quatrième serait signalée', async () => {
    const { id: missionId } = await mission();
    const [a, b, c] = [await letter(500, { missionId }), await letter(499.9, { missionId }), await letter(499.8, { missionId })];
    assert.equal((await twins(a)).length, 2);
    assert.equal((await act(a.id, 'distinct', undefined, compta)).status, 403);
    ok(await act(a.id, 'distinct'));
    assert.deepEqual([await twins(a), await twins(b), await twins(c)], [[], [], []]);
    const fourth = await letter(-0.01, { missionId, number: null });
    await prisma.waybill.update({ where: { id: a.id }, data: { scannedAt: new Date() } }); // dans les 7 jours
    assert.deepEqual(await twins(fourth), [a.id]);
  });

  test('écarter : motif obligatoire, hors des listes et des factures, puis remise en place', async () => {
    const { id: missionId } = await mission();
    const [keep, extra] = [await letter(600, { missionId, status: 'ASSIGNED', assignedAt: new Date() }), await letter(599.9, { missionId, status: 'ASSIGNED', assignedAt: new Date() })];
    assert.equal((await act(extra.id, 'discard', { reason: '' })).status, 400);
    assert.equal((await act(extra.id, 'discard', { reason: 'Doublon' }, compta)).status, 403);
    const discarded = ok(await act(extra.id, 'discard', { reason: 'Doublon' }));
    assert.deepEqual([discarded.status, discarded.discardReason, discarded.twins], ['DISCARDED', 'Doublon', []]);
    assert.deepEqual(await twins(keep), [], 'l’autre n’est plus signalée');
    const listed = async (query) => (await get(`/waybills?${query}&pageSize=200`, compta)).items.some((w) => w.id === extra.id);
    assert.deepEqual([await listed('status=ASSIGNED&invoiced=false'), await listed('status=DISCARDED')], [false, true]);
    assert.equal((await api('POST', '/invoices/from-waybills', { token: compta, body: { waybillIds: [extra.id] } })).status, 400);
    assert.equal((await act(extra.id, 'assign', { clientId: client.id })).status, 409);
    assert.equal((await act(extra.id, 'discard', { reason: 'Encore' })).status, 409);
    assert.equal(ok(await act(extra.id, 'restore')).status, 'ASSIGNED');
    assert.equal((await act(extra.id, 'restore')).status, 409);
    const logs = await prisma.auditLog.findMany({ where: { entityId: extra.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(logs.map((l) => l.after.status), ['DISCARDED', 'ASSIGNED']);

    // Déjà sur une facture : on ne l'écarte plus
    ok(await api('POST', '/invoices/from-waybills', { token: compta, body: { waybillIds: [extra.id] } }), 201);
    assert.equal((await act(extra.id, 'discard', { reason: 'Trop tard' })).status, 409);
  });

  test('le conducteur ne voit ni le motif, ni la clé, ni qui a écarté sa lettre', async () => {
    const { FOR_DRIVER_HIDDEN } = { FOR_DRIVER_HIDDEN: ['discardReason', 'discardedById', 'numberKey', 'distinctAt', 'assignedById'] };
    const source = await letter(700);
    const detail = await get(`/waybills/${source.id}`);
    assert.ok(!('numberKey' in detail) && !('distinctAt' in detail) && !('requestId' in detail));
    const { WaybillsService } = await import('../dist/modules/waybills/waybills.service.js');
    const mine = await new WaybillsService(prisma).getMine(source.id, driverId);
    assert.ok(FOR_DRIVER_HIDDEN.every((key) => !(key in mine)), Object.keys(mine).join());
  });

  test('charges identiques envoyées au même instant, sans identifiant : une seule passe', async () => {
    const [nature] = await get('/charge-natures', compta);
    const send = (extra = {}) => {
      const form = new FormData();
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
      for (const [key, value] of Object.entries({ spentOn: today, natureId: nature.id, supplier: `Garage ${run}`, amountTtcCents: '12345', payment: 'CARD', paidBy: 'Société', comment: 'Essai', ...extra })) form.append(key, value);
      return api('POST', '/charges', { token: compta, form });
    };
    const results = await Promise.all(Array.from({ length: 8 }, () => send()));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, ...Array(7).fill(409)]);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.body.code === 'CHARGE_DUPLICATE'));
    ok(await send({ confirmDuplicate: 'true' }), 201);
    assert.equal(await prisma.charge.count({ where: { supplier: `Garage ${run}` } }), 2);
  });
});
