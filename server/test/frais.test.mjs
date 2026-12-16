// Notes de frais : justificatif, montant, validation, remboursement.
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

describe('notes de frais', () => {
  let compta, rh, alice, bruno;

  before(async () => {
    await startApi();
    [compta, rh] = [(await login('compta@convoi.example')).accessToken, (await login('rh@convoi.example')).accessToken];
    const newDriver = async (name) => {
      const email = `${name}.frais.${run}@convoi.example`;
      const { activationCode, driver } = ok(await api('POST', '/drivers', { token: rh, body: { email, firstName: name, lastName: 'Frais' } }), 201);
      await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } });
      return { id: driver.id, token: (await login(email, { device: device(`fr-${name}-${run}`) })).accessToken };
    };
    [alice, bruno] = [await newDriver('alice'), await newDriver('bruno')];
  });
  after(stopApi);

  const send = (fields = {}, receipt = png(), token = alice.token) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ category: 'PEAGE', amountTtc: '38,40', spentAt: day(-1), ...fields })) form.append(key, value);
    if (receipt) form.append('file', receipt, 'ticket.png');
    return api('POST', '/me/expenses', { token, form });
  };
  const step = (path, body, token = compta) => api('POST', `/expenses/${path}`, { token, body });
  const mine = async () => ok(await api('GET', '/me/expenses', { token: alice.token }));
  let toll, meal;

  test('justificatif obligatoire, montant et date vérifiés', async () => {
    assert.equal((await send({}, null)).status, 400);
    assert.equal((await send({}, new Blob(['texte']))).status, 400);
    for (const amountTtc of ['0', '-5', '12,345', 'abc', '6000', '']) assert.equal((await send({ amountTtc })).status, 400, `montant ${amountTtc}`);
    assert.equal((await send({ spentAt: day(1) })).status, 400);
    assert.equal((await send({ category: 'CADEAU' })).status, 400);
    assert.deepEqual(await mine(), []);

    toll = ok(await send(), 201);
    assert.deepEqual([toll.status, Number(toll.amountTtc)], ['PENDING', 38.4]);
    meal = ok(await send({ category: 'REPAS', amountTtc: '15.5' }), 201);
  });

  test('renvoyée après une coupure, la note n’est créée qu’une fois', async () => {
    const requestId = randomUUID();
    const answers = await Promise.all([send({ requestId }), send({ requestId })]);
    const again = ok(await send({ requestId }), 201);
    assert.deepEqual(new Set(answers.map((a) => ok(a, 201).id)), new Set([again.id]));
    assert.notEqual(ok(await send({ requestId }, png(), bruno.token), 201).id, again.id, 'un autre conducteur');
    assert.equal((await mine()).length, 3);
    ok(await step(`${again.id}/reject`, { reason: 'Doublon' }));
  });

  test('droits : la comptabilité seulement, et chacun ses justificatifs', async () => {
    assert.equal((await api('GET', '/expenses', { token: rh })).status, 403);
    assert.equal((await api('GET', '/expenses', { token: alice.token })).status, 403);
    assert.equal((await step(`${toll.id}/approve`, undefined, alice.token)).status, 403);
    const read = async (token) => (await api('GET', `/files/${toll.receiptId}`, { token })).status;
    assert.deepEqual(await Promise.all([compta, alice.token, bruno.token, rh].map(read)), [200, 200, 403, 403]);
  });

  test('validation puis remboursement, une seule fois', async () => {
    assert.equal((await step('reimburse', { ids: [toll.id] })).status, 409, 'pas encore validée');
    const twice = await Promise.all([step(`${toll.id}/approve`), step(`${toll.id}/reject`, { reason: 'Non' })]);
    assert.deepEqual(twice.map((a) => a.status).sort(), [200, 409]);
    if (twice[0].status !== 200) return; // le refus est passé le premier
    assert.equal((await step('reimburse', { ids: [toll.id, meal.id] })).status, 409, 'tout ou rien');
    assert.equal((await mine()).find((e) => e.id === toll.id).status, 'APPROVED');
    ok(await step(`${meal.id}/approve`));

    const list = ok(await api('GET', `/expenses?status=APPROVED&driverId=${alice.id}`, { token: compta }));
    assert.deepEqual([list.total, Number(list.totalTtc)], [2, 53.9]);
    const found = ok(await api('GET', '/expenses?status=APPROVED&q=frais', { token: compta })).items;
    assert.ok(found.length >= 2 && found.every((e) => e.driver.user.lastName === 'Frais'), 'recherche par nom');
    const paid = ok(await step('reimburse', { ids: [toll.id, meal.id] }));
    assert.deepEqual([paid.count, Number(paid.totalTtc)], [2, 53.9]);
    assert.equal((await step('reimburse', { ids: [toll.id] })).status, 409, 'jamais deux fois');
    assert.ok((await mine()).find((e) => e.id === toll.id).reimbursedAt);
    assert.equal(await prisma.auditLog.count({ where: { entity: 'Expense', entityId: toll.id } }), 3);
  });

  test('refus : motif obligatoire, visible du conducteur', async () => {
    const other = ok(await send({ category: 'AUTRE', comment: 'Parapluie' }), 201);
    assert.equal((await step(`${other.id}/reject`, {})).status, 400);
    ok(await step(`${other.id}/reject`, { reason: 'Dépense personnelle' }));
    const seen = (await mine()).find((e) => e.id === other.id);
    assert.deepEqual([seen.status, seen.rejectionReason], ['REJECTED', 'Dépense personnelle']);
    assert.ok(!('decidedById' in seen));
  });
});
