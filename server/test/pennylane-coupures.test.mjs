// Liaison Pennylane : une coupure à n'importe quel moment ne crée jamais de doublon (API simulée).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { prisma } from './helpers.mjs';
import { again, client, compta, find, invoice, ok, remoteOf, send, settled, setup, sim, status } from './pennylane-aide.mjs';

setup({ enabled: true });

describe('coupures et doublons', () => {
  test('réponse perdue après l’enregistrement : retrouvée, jamais importée deux fois', async () => {
    const doc = await invoice();
    sim.state.failure = (method, path) => (path === '/customer_invoices/import' ? 'cut-after' : undefined);
    await send(doc.id);
    assert.equal(remoteOf(doc.id).length, 1, 'Pennylane l’a bien reçue');
    const waiting = await find('QUEUE', doc.id);
    assert.equal(waiting.attempts, 1);
    assert.match(waiting.error, /injoignable/);
    assert.match((await status()).problem.message, /injoignable/);
    sim.state.failure = () => undefined;
    await again();
    assert.equal(remoteOf(doc.id).length, 1);
    assert.equal((await find('SENT', doc.id)).status, 'SENT');
    assert.equal((await status()).problem, null);
  });

  test('recherche de Pennylane en retard : ni « Relancer » ni « Renvoyer » ne créent un doublon', async () => {
    const doc = await invoice();
    sim.state.acceptTwins = true;
    sim.state.failure = (method, path) => (path === '/customer_invoices/import' ? 'cut-after' : undefined);
    await send(doc.id);
    sim.state.failure = () => undefined;
    const [created] = remoteOf(doc.id);
    sim.state.unindexed.add(created.id);
    const { itemId, error } = await find('QUEUE', doc.id);
    assert.match(error, /peut-être abouti/);
    for (let i = 0; i < 3; i++) {
      await again({ early: true });
      ok(await compta('POST', `/pennylane/items/${itemId}/retry`));
      await settled();
    }
    assert.equal(remoteOf(doc.id).length, 1, 'rien n’est renvoyé pendant les 5 minutes');
    const { nextAttemptAt } = await find('QUEUE', doc.id);
    assert.ok(new Date(nextAttemptAt) - Date.now() > 4 * 60_000, nextAttemptAt);

    sim.state.unindexed.clear();
    await again();
    sim.state.acceptTwins = false;
    assert.equal(remoteOf(doc.id).length, 1);
    assert.equal((await find('SENT', doc.id)).status, 'SENT');
  });

  test('réponse perdue à chaque étape : un seul client, une seule facture', async () => {
    const doc = await invoice();
    for (const step of ['/company_customers', '/file_attachments', '/customer_invoices/import']) {
      let cut = false;
      sim.state.failure = (method, path) => (path === step && !cut ? ((cut = true), 'cut-after') : undefined);
      if (step === '/company_customers') await send(doc.id);
      else await again();
      assert.ok(cut, step);
    }
    sim.state.failure = () => undefined;
    await again();
    assert.equal(sim.state.customers.filter((c) => c.external_reference === doc.client.id).length, 1);
    assert.equal(remoteOf(doc.id).length, 1);
  });

  test('serveur arrêté au milieu d’un envoi : repris après dix minutes, sans doublon', async () => {
    const doc = await invoice();
    await send(doc.id);
    const { itemId } = await find('SENT', doc.id);
    // Comme si l'arrêt avait eu lieu juste avant d'enregistrer la réponse
    const interrupted = (minutes) => prisma.pennylaneItem.update({ where: { id: itemId }, data: { status: 'SENDING', remoteId: null, sentAt: null, claimedAt: new Date(Date.now() - minutes * 60_000) } });
    await interrupted(2);
    await again();
    assert.equal((await find('QUEUE', doc.id)).status, 'SENDING');
    await interrupted(11);
    await again();
    assert.equal((await find('SENT', doc.id)).status, 'SENT');
    assert.equal(remoteOf(doc.id).length, 1);
  });

  test('facture déjà saisie par le comptable : reliée si le montant est le même, sinon erreur claire', async () => {
    const [same, other] = [await invoice(), await invoice()];
    sim.state.invoices.push({ id: 21, invoice_number: same.number, currency_amount: '1200.00' }, { id: 22, invoice_number: other.number, currency_amount: '999.00' });
    const before = sim.state.invoices.length;
    await send(same.id, other.id);
    assert.equal((await prisma.pennylaneItem.findUnique({ where: { invoiceId: same.id } })).remoteId, '21');
    assert.match((await find('ERROR', other.id)).error, /existe déjà dans Pennylane avec un autre montant/);
    assert.equal(sim.state.invoices.length, before);
  });

  test('même PDF déjà présent dans Pennylane : relié au lieu d’être renvoyé', async () => {
    const doc = await invoice();
    sim.state.invoices.push({ id: 31, currency_amount: '1200.00' });
    sim.state.failure = (method, path) => (path === '/customer_invoices/import' ? [409, { status: 409, error: 'A document with ID 31 already exists with such attachment.' }] : undefined);
    await send(doc.id);
    assert.equal((await prisma.pennylaneItem.findUnique({ where: { invoiceId: doc.id } })).remoteId, '31');
  });

  test('un filtre ignoré par Pennylane ne relie jamais une facture à une autre', async () => {
    const doc = await invoice();
    sim.state.failure = (method, path) => (method === 'GET' && path === '/customer_invoices' ? [200, { items: sim.state.invoices, has_more: false }] : undefined);
    await send(doc.id);
    assert.equal(remoteOf(doc.id).length, 1);
    assert.equal((await prisma.pennylaneItem.findUnique({ where: { invoiceId: doc.id } })).remoteId, String(remoteOf(doc.id)[0].id));
  });

  test('double clic : une seule ligne dans la file, un seul envoi', async () => {
    const doc = await invoice();
    await Promise.all([1, 2, 3].map(() => compta('POST', '/pennylane/send', { invoiceIds: [doc.id] })));
    await settled();
    assert.equal(await prisma.pennylaneItem.count({ where: { invoiceId: doc.id } }), 1);
    assert.equal(remoteOf(doc.id).length, 1);
  });
});
