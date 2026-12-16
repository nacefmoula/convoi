// Messagerie : destinataires, droits, accusés « reçu » et « lu et compris ».
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

describe('messagerie', () => {
  let exploitation, rh, alice, bruno, alicePhone;

  before(async () => {
    await startApi();
    [exploitation, rh] = [(await login('exploitation@convoi.example')).accessToken, (await login('rh@convoi.example')).accessToken];
    const newDriver = async (name) => {
      const email = `${name}.msg.${run}@convoi.example`;
      const { activationCode, driver } = ok(await api('POST', '/drivers', { token: exploitation, body: { email, firstName: name, lastName: 'Message' } }), 201);
      await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } });
      return { id: driver.id, email, token: (await login(email, { device: device(`msg-${name}-${run}`) })).accessToken };
    };
    [alice, bruno] = [await newDriver('alice'), await newDriver('bruno')];
    alicePhone = (await login(alice.email, { device: device(`msg-perso-${run}`) })).accessToken;
  });
  after(stopApi);

  const send = (body, token = exploitation) => api('POST', '/messages', { token, body });
  const inbox = async (token) => ok(await api('GET', '/me/messages', { token }));
  const seen = async (id) => ok(await api('GET', `/messages/${id}`, { token: exploitation }));
  let message;

  test('réservée à l’exploitation ; destinataires et texte obligatoires', async () => {
    const body = { driverIds: [alice.id], body: 'Verglas sur l’A6' };
    assert.equal((await send(body, rh)).status, 403);
    assert.equal((await send(body, alice.token)).status, 403);
    assert.equal((await send({ body: 'Bonjour' })).status, 400);
    assert.equal((await send({ driverIds: [], body: 'Bonjour' })).status, 400);
    assert.equal((await send({ ...body, body: '   ' })).status, 400);
    assert.equal((await send({ ...body, all: true })).status, 400);
    message = ok(await send(body), 201);
    assert.deepEqual([message.receipts.length, message.readCount], [1, 0]);
  });

  test('seul le destinataire le reçoit ; « reçu » ne vaut pas « lu »', async () => {
    assert.equal((await inbox(bruno.token)).total, 0);
    const { items, unread } = await inbox(alice.token);
    assert.deepEqual([items[0].id, items[0].readAt, unread], [message.id, null, 1]);
    assert.ok(!('receipts' in items[0]));
    assert.equal((await seen(message.id)).receipts[0].deliveredAt, null, 'lire la liste ne change rien');

    ok(await api('POST', '/me/messages/received', { token: bruno.token, body: { ids: [message.id] } }), 204);
    assert.equal((await seen(message.id)).receipts[0].deliveredAt, null, 'accusé d’un autre conducteur');
    ok(await api('POST', '/me/messages/received', { token: alice.token, body: { ids: [message.id] } }), 204);
    const [receipt] = (await seen(message.id)).receipts;
    assert.ok(receipt.deliveredAt);
    assert.equal(receipt.readAt, null);
  });

  test('« lu et compris » : une seule heure, commune aux appareils du conducteur', async () => {
    assert.equal((await api('POST', `/me/messages/${message.id}/read`, { token: bruno.token })).status, 404);
    const { readAt } = ok(await api('POST', `/me/messages/${message.id}/read`, { token: alice.token }));
    assert.ok(readAt);
    assert.equal(ok(await api('POST', `/me/messages/${message.id}/read`, { token: alicePhone })).readAt, readAt);
    const { items, unread } = await inbox(alicePhone);
    assert.deepEqual([items[0].readAt, unread], [readAt, 0]);
    const after = await seen(message.id);
    assert.deepEqual([after.readCount, after.receipts[0].readAt], [1, readAt]);
    assert.equal(await prisma.auditLog.count({ where: { entity: 'MessageReceipt', after: { path: ['messageId'], equals: message.id } } }), 2);
  });

  test('à tous : les conducteurs actifs seulement ; un conducteur suspendu est refusé', async () => {
    ok(await api('PATCH', `/drivers/${bruno.id}`, { token: exploitation, body: { status: 'SUSPENDED' } }));
    assert.equal((await send({ driverIds: [alice.id, bruno.id], body: 'Réunion' })).status, 409);
    const sent = ok(await send({ all: true, subject: 'Info', body: 'Réunion vendredi' }), 201);
    const ids = sent.receipts.map((r) => r.driver.id);
    assert.equal(ids.length, await prisma.driver.count({ where: { status: 'ACTIVE' } }));
    assert.ok(ids.includes(alice.id) && !ids.includes(bruno.id));
  });
});
