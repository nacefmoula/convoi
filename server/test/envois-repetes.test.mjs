// Travail à plusieurs et réponses perdues : un paiement ou une facture ne se double pas, le brouillon d'un collègue ne s'efface pas.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

describe('envois répétés et travail à plusieurs', () => {
  let compta, admin, client;
  const ok = (response, status = 201) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body;
  };
  const line = (unitPriceHt = 100) => ({ designation: 'Transport de test', quantity: 1, unitPriceHt, vatRate: 20 });
  const send = (method, path, body, token = compta) => api(method, path, { token, body });
  const draft = async (extra = {}) => ok(await send('POST', '/invoices', { clientId: client.id, lines: [line()], ...extra }));
  const issued = async () => ok(await send('POST', `/invoices/${(await draft()).id}/issue`), 200);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });

  before(async () => {
    await startApi();
    compta = (await login('compta@convoi.example')).accessToken;
    admin = (await login('admin@convoi.example')).accessToken;
    client = ok(await send('POST', '/clients', { name: `Client répété ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' }));
  });
  after(stopApi);

  test('paiement renvoyé après une réponse perdue, ou deux fois au même instant : enregistré une fois', async () => {
    const invoice = await issued();
    const body = { amount: 40, paidOn: today, method: 'Virement', requestId: randomUUID() };
    const pay = (extra) => send('POST', `/invoices/${invoice.id}/payments`, { ...body, ...extra });
    const answers = await Promise.all([pay(), pay(), pay()]);
    answers.push(await pay());
    for (const answer of answers) assert.equal(ok(answer).payments.length, 1);
    // Un autre paiement du même montant reste possible ; sans identifiant aussi
    assert.equal(ok(await pay({ requestId: randomUUID() })).payments.length, 2);
    assert.equal(ok(await pay({ requestId: undefined, amount: 1 })).payments.length, 3);
  });

  test('remboursement renvoyé : une fois', async () => {
    const invoice = await issued();
    ok(await send('POST', `/invoices/${invoice.id}/payments`, { amount: 150, paidOn: today, confirmOverpayment: true }));
    const refund = { amount: 10, paidOn: today, refund: true, requestId: randomUUID() };
    await Promise.all([1, 2].map(() => send('POST', `/invoices/${invoice.id}/payments`, refund)));
    assert.equal(await prisma.payment.count({ where: { invoiceId: invoice.id } }), 2);
  });

  test('facture, avoir et devis envoyés deux fois : un seul brouillon', async () => {
    const requestId = randomUUID();
    const twice = await Promise.all([draft({ requestId }), draft({ requestId })]);
    assert.equal(twice[0].id, twice[1].id);
    const { id } = await issued();
    const credit = { reason: 'Essai', requestId: randomUUID() };
    const credits = await Promise.all([1, 2].map(() => send('POST', `/invoices/${id}/credit-notes`, credit)));
    assert.equal(ok(credits[0]).id, ok(credits[1]).id);
    const quote = { clientId: client.id, lines: [line()], requestId: randomUUID() };
    const quotes = await Promise.all([1, 2].map(() => send('POST', '/quotes', quote)));
    assert.equal(ok(quotes[0]).number, ok(quotes[1]).number);
  });

  test('mission, client, message et ajustement de congés envoyés deux fois : enregistrés une fois', async () => {
    const exploitation = (await login('exploitation@convoi.example')).accessToken;
    const rh = (await login('rh@convoi.example')).accessToken;
    const driver = await prisma.driver.findFirstOrThrow({ where: { user: { lastName: 'Petit' } } });
    const twice = async (path, body, token) => {
      const requestId = randomUUID();
      const answers = await Promise.all([1, 2].map(() => send('POST', path, { ...body, requestId }, token)));
      answers.push(await send('POST', path, { ...body, requestId }, token));
      return answers.map((answer) => ok(answer));
    };
    const same = (answers) => assert.equal(new Set(answers.map((a) => a.id)).size, 1);

    const own = ok(await send('POST', '/clients', { name: `Client missions ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' }));
    const mission = { clientId: own.id, driverId: driver.id, pickupAddress: '1 rue A', pickupCity: 'Lyon', pickupAt: '2031-03-03T07:00:00Z', deliveryAddress: '2 rue B', deliveryCity: 'Dijon', deliveryAt: '2031-03-03T11:00:00Z' };
    const missions = await twice('/missions', mission, exploitation);
    same(missions);
    // Un autre envoi du même contenu reste possible, et la modification n'accepte pas d'identifiant
    assert.notEqual(ok(await send('POST', '/missions', { ...mission, requestId: randomUUID() }, exploitation)).id, missions[0].id);
    assert.equal((await send('PATCH', `/missions/${missions[0].id}`, { requestId: randomUUID() }, exploitation)).status, 400);

    same(await twice('/clients', { name: `Client double ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' }, compta));
    same(await twice('/messages', { driverIds: [driver.id], body: `Une seule fois ${run}` }, exploitation));
    const reason = `Une seule fois ${run}`;
    await twice(`/drivers/${driver.id}/leave-adjustments`, { days: 1, reason }, rh);
    assert.equal(await prisma.leaveAdjustment.count({ where: { driverId: driver.id, reason } }), 1);

    // L'identifiant d'envoi reste au bureau
    const { accessToken } = await login('l.petit@convoi.example', { device: device(`envois-${run}`) });
    for (const path of ['/me/missions', `/me/missions/${missions[0].id}`, '/me/messages', '/me/leaves']) {
      const answer = await send('GET', path, undefined, accessToken);
      assert.equal(answer.status, 200, path);
      assert.doesNotMatch(JSON.stringify(answer.body), /requestId/, path);
    }
  });

  test('TVA d’une note de frais effacée à la validation', async () => {
    const note = await prisma.expense.findFirstOrThrow({ where: { status: 'PENDING' } });
    await prisma.expense.update({ where: { id: note.id }, data: { vatAmount: 1 } });
    assert.equal(ok(await send('POST', `/expenses/${note.id}/approve`, { vatAmount: null }), 200).vatAmount, null);
  });

  test("l'identifiant d'une autre personne ne donne pas accès à sa facture", async () => {
    const requestId = randomUUID();
    const mine = await draft({ requestId });
    const other = ok(await send('POST', '/invoices', { clientId: client.id, lines: [line()], requestId }, admin));
    assert.notEqual(other.id, mine.id);
  });

  test('brouillon de facture modifié par un collègue : ni écrasé, ni émis sans avoir été relu', async () => {
    const seen = await draft();
    const theirs = ok(await send('PATCH', `/invoices/${seen.id}`, { lines: [line(650), line(90)], seenAt: seen.updatedAt }, admin), 200);
    for (const answer of [
      await send('PATCH', `/invoices/${seen.id}`, { lines: [line(500)], seenAt: seen.updatedAt }),
      await send('POST', `/invoices/${seen.id}/issue`, { seenAt: seen.updatedAt }),
    ]) {
      assert.equal(answer.status, 409);
      assert.equal(answer.body.code, 'DRAFT_CHANGED');
    }
    const kept = ok(await send('GET', `/invoices/${seen.id}`), 200);
    assert.deepEqual([kept.status, kept.totalHt], ['DRAFT', '740']);
    assert.equal(ok(await send('POST', `/invoices/${seen.id}/issue`, { seenAt: theirs.updatedAt }), 200).status, 'ISSUED');
  });

  test('brouillon de devis modifié par un collègue : ni écrasé, ni envoyé au client', async () => {
    const seen = ok(await send('POST', '/quotes', { clientId: client.id, lines: [line()] }));
    ok(await send('PATCH', `/quotes/${seen.id}`, { notes: 'Du collègue' }, admin), 200);
    assert.equal((await send('PATCH', `/quotes/${seen.id}`, { notes: 'Le mien', seenAt: seen.updatedAt })).body.code, 'DRAFT_CHANGED');
    assert.equal((await send('POST', `/quotes/${seen.id}/send`, { to: 'client@example.test', seenAt: seen.updatedAt })).body.code, 'DRAFT_CHANGED');
    const kept = ok(await send('GET', `/quotes/${seen.id}`), 200);
    assert.deepEqual([kept.status, kept.notes], ['DRAFT', 'Du collègue']);
  });

  test('missions : par jour et par recherche dans toute la base, pas seulement les 200 dernières', async () => {
    const { accessToken: token } = await login('exploitation@convoi.example');
    const at = (day, hour) => `2031-03-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`;
    const mission = async (city, from, to) => ok(await send('POST', '/missions', {
      clientId: client.id, pickupAddress: '1 rue A', pickupCity: city, pickupAt: from, deliveryAddress: '2 rue B', deliveryCity: 'Dijon', deliveryAt: to,
    }, token));
    const town = `Ville${run}`;
    const [before, night, day] = [await mission(town, at(9, 6), at(9, 20)), await mission(town, at(9, 22), at(10, 4)), await mission(town, at(10, 8), at(10, 12))];
    await mission(town, at(11, 0), at(11, 8));
    const list = async (query) => ok(await send('GET', `/missions?pageSize=200&${query}`, undefined, token), 200).items.map((m) => m.reference);
    assert.deepEqual((await list(`from=${at(10, 0)}&to=${at(11, 0)}&q=${town}`)).sort(), [night.reference, day.reference].sort());
    assert.deepEqual(await list(`q=${before.reference}`), [before.reference]);
    assert.equal((await list(`q=${encodeURIComponent(client.name)}`)).length, 4);
    assert.equal((await send('GET', '/missions?from=demain', undefined, token)).status, 400);
    // L'écran du jour lit de la plus matinale à la plus tardive, sans dépendre du nombre de missions à venir
    assert.deepEqual(await list(`q=${town}&order=asc`), (await list(`q=${town}`)).reverse());
    assert.equal((await list(`q=${town}&order=asc`))[0], before.reference);
  });

  test('factures : recherche par numéro et par client', async () => {
    const { number } = await issued();
    const list = async (q) => ok(await send('GET', `/invoices?q=${encodeURIComponent(q)}`), 200).items;
    assert.deepEqual((await list(number.toLowerCase())).map((i) => i.number), [number]);
    assert.ok((await list(client.name)).every((i) => i.client.name === client.name));
  });

  test('fenêtre enregistrée sans rien changer : accepté, rien ne bouge (contrat, avec ou sans fichier)', async () => {
    const contract = ok(await send('POST', '/contracts', { clientId: client.id, number: `CT-${run}`, startDate: today, label: 'Objet' }));
    const after = ok(await api('PATCH', `/contracts/${contract.id}`, { token: compta, form: new FormData() }), 200);
    assert.deepEqual([after.number, after.label], [contract.number, 'Objet']);
  });

  test('rôle changé : la session ouverte se ferme, la suivante a les nouveaux droits', async () => {
    const email = `role-${run}@convoi.example`;
    const { user, activationCode } = ok(await send('POST', '/users', { email, firstName: 'Rôle', lastName: 'Changé', role: 'PARC' }, admin));
    ok(await api('POST', '/auth/activate', { body: { email, code: activationCode, password: 'Demo1234!' } }), 204);
    const { accessToken } = await login(email);
    ok(await send('PATCH', `/users/${user.id}`, { role: 'RH' }, admin), 200);
    assert.equal((await send('GET', '/auth/me', undefined, accessToken)).status, 401);
    assert.equal((await login(email)).user.role, 'RH');
  });
});
