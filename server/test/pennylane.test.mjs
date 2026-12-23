// Liaison Pennylane avec une API simulée (pennylane-simule.mjs) : jamais d'appel au vrai service.
// Droits, activation, contenu envoyé au centime pour les factures et les avoirs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { api, prisma } from './helpers.mjs';
import { client, compta, credit, day, documents, find, invoice, ok, remoteOf, send, settings, settled, setup, sim, status, sum, tokens } from './pennylane-aide.mjs';

setup({ enabled: false });

describe('activation', () => {
  test('désactivée par défaut ; réservée à la compta et à l’administrateur, réglages à l’administrateur', async () => {
    const state = await status();
    assert.equal(state.available, true);
    assert.equal(state.enabled, false);
    assert.equal(state.automatic, false);
    const id = '00000000-0000-4000-8000-000000000000';
    for (const name of ['exploitation', 'rh', 'parc', 'driver']) {
      for (const [method, path] of [['GET', '/pennylane/status'], ['GET', '/pennylane/documents'], ['POST', '/pennylane/test'], ['POST', '/pennylane/send'], ['POST', '/pennylane/run'], ['POST', '/pennylane/payments/refresh'], ['POST', `/pennylane/items/${id}/retry`], ['PUT', '/pennylane/settings']]) {
        assert.equal((await api(method, path, { token: tokens[name], body: method === 'GET' ? undefined : {} })).status, 403, `${name} ${path}`);
      }
    }
    assert.equal((await api('PUT', '/pennylane/settings', { token: tokens.compta, body: { enabled: true, automatic: true, charges: true, startOn: day() } })).status, 403);
    assert.equal((await compta('POST', '/pennylane/send', { all: true })).status, 409);
    assert.equal(sim.state.calls.length, 0, 'aucun appel tant que rien n’est demandé');
  });

  test('tester la connexion : lecture seule, donne le nom du dossier', async () => {
    const result = ok(await compta('POST', '/pennylane/test'));
    assert.equal(result.company.name, 'CONVOI');
    assert.deepEqual(sim.state.calls.map((c) => `${c.method} ${c.path}`), ['GET /me']);
  });

  test('le dossier d’une autre société est refusé', async () => {
    ok(await api('PATCH', '/settings/company', { token: tokens.admin, body: { siret: '00000000000012' } }));
    sim.state.company = { id: 5, name: 'AUTRE SOCIETE', reg_no: '999999999' };
    assert.match(ok(await compta('POST', '/pennylane/test')).warning, /AUTRE SOCIETE.*999999999.*000000000/);
    const refused = await settings();
    assert.equal(refused.status, 409);
    assert.equal((await status()).enabled, false);
    sim.state.company = { id: 77, name: 'CONVOI', reg_no: '000000000' };
  });

  test('jeton refusé : message clair, liaison non activée', async () => {
    sim.state.revoked = true;
    const refused = await settings();
    assert.equal(refused.status, 400);
    assert.match(refused.body.message, /refuse le jeton/);
    sim.state.revoked = false;
  });

  test('activation : rien ne part seul, les documents antérieurs ne sont pas proposés', async () => {
    const old = await invoice();
    await prisma.invoice.update({ where: { id: old.id }, data: { issueDate: new Date('2026-01-05') } });
    const recent = await invoice();
    const state = ok(await settings());
    assert.equal(state.companyName, 'CONVOI');
    await settled();
    assert.ok(await find('TODO', recent.id));
    assert.equal(await find('TODO', old.id), undefined);
    assert.equal(sim.state.invoices.length, 0);
  });
});

describe('factures et avoirs', () => {
  test('facture : numéro, dates, client et montants identiques ; une seule fois', async () => {
    const who = await client({ siret: '73282932000074', vatNumber: 'FR44732829320', email: 'compta@exemple.test', phone: '01 99 00 11 22' });
    // Trois lignes à 0,33 € : 0,99 € HT, 0,20 € de TVA sur la facture, alors que chaque ligne arrondie ferait 0,21 €
    const lines = [...[1, 2, 3].map(() => ({ designation: 'Frais', quantity: 1, unitPriceHt: 0.33, vatRate: 20 })), { designation: 'Repas', quantity: 3, unit: 'repas', unitPriceHt: 12.35, vatRate: 10 }, { designation: 'Export', quantity: 1, unitPriceHt: 50, vatRate: 0 }];
    const doc = await invoice({ clientId: who.id, lines, vatExemptionNote: 'Exonération de TVA' });
    await send(doc.id);
    const [remote] = remoteOf(doc.id);
    assert.equal(remote.invoice_number, doc.number);
    assert.equal(remote.date, doc.issueDate.slice(0, 10));
    assert.equal(remote.deadline, doc.dueDate.slice(0, 10));
    assert.equal(remote.currency_amount_before_tax, Number(doc.totalHt).toFixed(2));
    assert.equal(remote.currency_tax, Number(doc.totalVat).toFixed(2));
    assert.equal(remote.currency_amount, Number(doc.totalTtc).toFixed(2));
    assert.equal(sum(remote.invoice_lines, 'currency_amount'), Math.round(Number(doc.totalTtc) * 100));
    assert.equal(sum(remote.invoice_lines, 'currency_tax'), Math.round(Number(doc.totalVat) * 100));
    assert.deepEqual(remote.invoice_lines.map((l) => l.vat_rate), ['FR_200', 'FR_200', 'FR_200', 'FR_100', 'exempt']);
    const file = sim.state.files.find((f) => f.id === remote.file_attachment_id);
    assert.equal(file.filename, `${doc.number}.pdf`);
    assert.ok(file.content.startsWith('%PDF'));
    const customer = sim.state.customers.find((c) => c.id === remote.customer_id);
    assert.deepEqual(
      { name: customer.name, reg_no: customer.reg_no, vat: customer.vat_number, ref: customer.external_reference, address: customer.billing_address },
      { name: who.name, reg_no: '732829320', vat: 'FR44732829320', ref: who.id, address: { address: '1 rue du Test', postal_code: '69000', city: 'Lyon', country_alpha2: 'FR' } },
    );
    // Rien n'a changé chez nous, et un deuxième envoi est impossible
    assert.equal(ok(await compta('GET', `/invoices/${doc.id}`)).paymentStatus, 'UNPAID');
    assert.equal((await compta('POST', '/pennylane/send', { invoiceIds: [doc.id] })).status, 409);
    assert.equal(remoteOf(doc.id).length, 1);
    const row = await find('SENT', doc.id);
    assert.equal(row.status, 'SENT');
  });

  test('deux factures du même client : une seule fiche client', async () => {
    const who = await client();
    const [a, b] = [await invoice({ clientId: who.id }), await invoice({ clientId: who.id })];
    await send(a.id, b.id);
    assert.equal(sim.state.customers.filter((c) => c.external_reference === who.id).length, 1);
    assert.equal(remoteOf(a.id)[0].customer_id, remoteOf(b.id)[0].customer_id);
  });

  test('client déjà connu de Pennylane : retrouvé par son SIREN ou son nom exact, jamais recréé', async () => {
    const bySiren = await client({ siret: '55210055400013' });
    const byName = await client();
    sim.state.customers.push({ id: 11, name: 'Nom différent', reg_no: '552100554' }, { id: 12, name: byName.name.toUpperCase() });
    const [a, b] = [await invoice({ clientId: bySiren.id }), await invoice({ clientId: byName.id })];
    sim.state.customers.find((c) => c.id === 12).name = byName.name; // la recherche par nom respecte la casse du début
    await send(a.id, b.id);
    assert.equal(remoteOf(a.id)[0].customer_id, 11);
    assert.equal(remoteOf(b.id)[0].customer_id, 12);
  });

  test('avoir : montants négatifs, relié à sa facture, qui part avant lui', async () => {
    const doc = await invoice();
    const partial = await credit(doc.id, [{ designation: 'Remise', quantity: 2, unitPriceHt: 50, vatRate: 20 }]);
    await send(partial.id); // la facture d'origine attendait aussi : elle part avec lui
    const [origin] = remoteOf(doc.id);
    const [remote] = remoteOf(partial.id);
    assert.equal(remote.credited_invoice_id, origin.id);
    assert.deepEqual([remote.currency_amount_before_tax, remote.currency_tax, remote.currency_amount], ['-100.00', '-20.00', '-120.00']);
    assert.deepEqual([remote.invoice_lines[0].quantity, remote.invoice_lines[0].raw_currency_unit_price, remote.invoice_lines[0].currency_amount], [2, '-50.00', '-120.00']);
    assert.match(remote.label, new RegExp(`${partial.number} sur la facture ${doc.number}`));
    assert.ok(origin.id < remote.id);
  });

  test('avoir d’une facture trop ancienne : part sans lien, son libellé cite la facture', async () => {
    const doc = await invoice();
    const note = await credit(doc.id);
    await prisma.invoice.update({ where: { id: doc.id }, data: { issueDate: new Date('2026-01-05') } });
    await send(note.id);
    assert.equal(remoteOf(note.id)[0].credited_invoice_id, undefined);
    assert.equal(remoteOf(doc.id).length, 0);
  });

  test('un avoir attend sa facture si elle est en erreur, puis part dès qu’elle est passée', async () => {
    const doc = await invoice();
    const note = await credit(doc.id);
    sim.state.failure = (method, path, body) => (path === '/customer_invoices/import' && body.external_reference === doc.id ? [422, { error: 'Date invalide', status: 422 }] : undefined);
    await send(note.id);
    const blocked = await find('ERROR', doc.id);
    assert.match(blocked.error, /Refusé par Pennylane : Date invalide/);
    assert.match((await find('QUEUE', note.id)).error, new RegExp(`Attend l’envoi de la facture d’origine ${doc.number}`));
    assert.equal(remoteOf(note.id).length, 0);
    sim.state.failure = () => undefined;
    ok(await compta('POST', `/pennylane/items/${blocked.itemId}/retry`));
    await settled();
    assert.equal(remoteOf(note.id)[0].credited_invoice_id, remoteOf(doc.id)[0].id);
  });
});
