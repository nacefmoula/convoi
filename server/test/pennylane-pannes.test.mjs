// Liaison Pennylane : pannes, limite de débit, jeton refusé (API simulée).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { prisma } from './helpers.mjs';
import { again, compta, find, invoice, ok, remoteOf, send, settled, setup, sim, status } from './pennylane-aide.mjs';

setup({ enabled: true });

describe('pannes et limites', () => {
  test('panne de Pennylane : essais espacés, puis « en erreur » ; « Renvoyer » repart de zéro', async () => {
    const doc = await invoice();
    sim.state.failure = (method, path) => (path === '/file_attachments' ? [500, {}] : undefined);
    await send(doc.id);
    const first = await find('QUEUE', doc.id);
    assert.match(first.error, /en panne \(erreur 500\)/);
    const wait = (new Date(first.nextAttemptAt) - Date.now()) / 60_000;
    assert.ok(wait > 0.5 && wait <= 1, `prochain essai dans ${wait} min`);
    for (let i = 0; i < 7; i++) await again();
    const failed = await find('ERROR', doc.id);
    assert.equal(failed.attempts, 8);
    assert.match(failed.error, /8 essais/);
    sim.state.failure = () => undefined;
    await again();
    assert.equal(remoteOf(doc.id).length, 0, 'en erreur : plus d’essai sans décision');
    ok(await compta('POST', `/pennylane/items/${failed.itemId}/retry`));
    await settled();
    assert.equal(remoteOf(doc.id).length, 1);
    assert.equal((await compta('POST', `/pennylane/items/${failed.itemId}/retry`)).status, 409);
  });

  test('limite de débit : jamais plus de 25 requêtes en 5 secondes, et l’attente demandée est respectée', async () => {
    const docs = [];
    for (let i = 0; i < 6; i++) docs.push(await invoice());
    const from = sim.state.calls.length;
    let refused = 0;
    sim.state.failure = (method, path) => (path === '/customer_invoices/import' && refused++ === 0 ? [429, { error: 'Too many requests' }, { 'retry-after': '1' }] : undefined);
    await send(...docs.map((d) => d.id));
    const times = sim.state.calls.slice(from).map((c) => c.at);
    assert.ok(times.length > 25);
    for (let i = 25; i < times.length; i++) assert.ok(times[i] - times[i - 25] >= 4_900, `${times[i] - times[i - 25]} ms pour 26 requêtes`);
    for (const doc of docs) assert.equal(remoteOf(doc.id).length, 1);
    assert.equal(await prisma.pennylaneItem.count({ where: { invoiceId: { in: docs.map((d) => d.id) }, attempts: { gt: 0 } } }), 0, 'l’attente ne compte pas comme un échec');
  });

  test('jeton supprimé en cours de route : tout s’arrête, rien n’est perdu ni compté comme échec', async () => {
    const doc = await invoice();
    sim.state.failure = (method, path) => (path === '/customer_invoices/import' ? [401, { error: 'Unauthorized', status: 401 }] : undefined);
    await send(doc.id);
    const waiting = await find('QUEUE', doc.id);
    assert.equal(waiting.attempts, 0);
    assert.match((await status()).problem.message, /refuse le jeton/);
    sim.state.failure = () => undefined;
    await again();
    assert.equal(remoteOf(doc.id).length, 1);
  });

  test('erreur propre à un document : les suivants partent quand même', async () => {
    const [bad, good] = [await invoice(), await invoice()];
    sim.state.failure = (method, path, body) => (path === '/customer_invoices/import' && body.external_reference === bad.id ? [403, { error: 'Forbidden' }] : undefined);
    await send(bad.id, good.id);
    assert.match((await find('ERROR', bad.id)).error, /droit nécessaire/);
    assert.equal(remoteOf(good.id).length, 1);
    sim.state.failure = () => undefined;
    ok(await compta('POST', `/pennylane/items/${(await find('ERROR', bad.id)).itemId}/retry`));
    await settled();
  });
});
