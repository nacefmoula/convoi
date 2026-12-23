// Liaison Pennylane : charges, statut de paiement, envoi automatique, secret du jeton (API simulée).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { api, prisma, run } from './helpers.mjs';
import { again, charge, compta, documents, find, invoice, ok, remoteOf, send, settings, settled, setup, sim, status, tokens } from './pennylane-aide.mjs';
import { TOKEN } from './pennylane-simule.mjs';

setup({ enabled: true });

describe('charges', () => {
  const sendCharge = async (...chargeIds) => {
    ok(await compta('POST', '/pennylane/send', { chargeIds }));
    await settled();
  };
  const remoteCharge = (id) => sim.state.supplierInvoices.filter((i) => i.external_reference === id);

  test('photo convertie en PDF, fournisseur créé une fois, TVA reconnue', async () => {
    const supplier = `Garage ${run}`;
    const first = await charge({ supplier, amountTtcCents: 12_000, vatCents: 2_000 });
    const mixed = await charge({ supplier, amountTtcCents: 12_100, vatCents: 1_500 });
    const unknown = await charge({ supplier: supplier.toUpperCase(), amountTtcCents: 999, vatCents: null });
    await sendCharge(first.id, mixed.id, unknown.id);
    const [a, b, c] = [first, mixed, unknown].map((x) => remoteCharge(x.id)[0]);
    assert.deepEqual([a.currency_amount_before_tax, a.currency_tax, a.currency_amount, a.invoice_lines[0].vat_rate, a.import_as_incomplete], ['100.00', '20.00', '120.00', 'FR_200', false]);
    assert.equal(b.invoice_lines[0].vat_rate, 'mixed');
    assert.deepEqual([c.currency_tax, c.invoice_lines[0].vat_rate, c.import_as_incomplete], ['0.00', 'exempt', true]);
    assert.equal(new Set([a, b, c].map((x) => x.supplier_id)).size, 1);
    assert.equal(sim.state.suppliers.filter((s) => s.name === supplier).length, 1);
    const file = sim.state.files.find((f) => f.id === a.file_attachment_id);
    assert.ok(file.content.startsWith('%PDF') && file.filename.endsWith('.pdf'));
  });

  test('sans justificatif : jamais proposée ; le nombre est affiché', async () => {
    const missing = await charge({}, null);
    assert.equal(await find('TODO', missing.id), undefined);
    assert.ok((await status()).chargesWithoutReceipt >= 1);
  });

  test('annulée avant l’envoi : quitte la file ; annulée ou modifiée après : signalée, Pennylane n’est pas modifié', async () => {
    const early = await charge();
    sim.state.failure = (method, path) => (path === '/file_attachments' ? 'cut' : undefined);
    await sendCharge(early.id);
    ok(await compta('POST', `/charges/${early.id}/cancel`, { reason: 'Erreur' }));
    sim.state.failure = () => undefined;
    await again();
    assert.equal(await prisma.pennylaneItem.count({ where: { chargeId: early.id } }), 0);
    assert.equal(remoteCharge(early.id).length, 0);

    const [late, moved] = [await charge(), await charge()];
    await sendCharge(late.id, moved.id);
    assert.equal((await find('SENT', late.id)).changed, null);
    ok(await compta('POST', `/charges/${late.id}/cancel`, { reason: 'Erreur' }));
    const form = new FormData();
    form.append('amountTtcCents', '3300');
    ok(await api('PATCH', `/charges/${moved.id}`, { token: tokens.compta, form }));
    assert.equal((await find('SENT', late.id)).changed, 'CANCELLED');
    assert.equal((await find('SENT', moved.id)).changed, 'MODIFIED');
    assert.equal(remoteCharge(moved.id)[0].currency_amount, '22.00');
  });

  test('coupure après l’import d’une charge : aucun doublon', async () => {
    const one = await charge();
    sim.state.failure = (method, path) => (path === '/supplier_invoices/import' ? 'cut-after' : undefined);
    await sendCharge(one.id);
    sim.state.failure = () => undefined;
    await again();
    assert.equal(remoteCharge(one.id).length, 1);
    assert.equal((await find('SENT', one.id)).status, 'SENT');
  });
});

describe('statut de paiement et envoi automatique', () => {
  test('lu dans Pennylane, affiché, sans toucher à nos règlements', async () => {
    const doc = await invoice();
    await send(doc.id);
    Object.assign(remoteOf(doc.id)[0], { status: 'partially_paid', paid: false, remaining_amount_with_tax: '700.00' });
    ok(await compta('POST', '/pennylane/payments/refresh'));
    await settled();
    assert.deepEqual((({ status: s, paid, dueCents }) => ({ s, paid, dueCents }))((await find('SENT', doc.id)).remote), { s: 'partially_paid', paid: false, dueCents: 70_000 });
    Object.assign(remoteOf(doc.id)[0], { status: 'paid', paid: true, remaining_amount_with_tax: '0.00' });
    ok(await compta('POST', '/pennylane/payments/refresh'));
    await settled();
    const row = await find('SENT', doc.id);
    assert.equal(row.remote.paid, true);
    assert.equal(row.localPaymentStatus, 'UNPAID');
    const own = ok(await compta('GET', `/invoices/${doc.id}`));
    assert.deepEqual([own.paymentStatus, own.payments.length, Number(own.balanceDue)], ['UNPAID', 0, 1200]);
  });

  test('automatique : tout ce qui est nouveau part seul ; coupée, plus rien ne part', async () => {
    const [doc, cost] = [await invoice(), await charge()];
    ok(await settings({ automatic: true }));
    await settled();
    assert.equal(remoteOf(doc.id).length, 1);
    assert.equal((await find('SENT', cost.id)).automatic, true);
    assert.deepEqual((await documents('TODO')).length, 0);
    ok(await settings({ enabled: false, automatic: true }));
    const calls = sim.state.calls.length;
    await invoice();
    assert.equal((await compta('POST', '/pennylane/run')).status, 409);
    assert.equal(sim.state.calls.length, calls);
    ok(await settings());
    await settled();
  });

  test('jeton d’un autre dossier : envois arrêtés, changement de dossier refusé', async () => {
    sim.state.company = { id: 78, name: 'DOSSIER BIS', reg_no: null };
    const refused = await settings();
    assert.equal(refused.status, 409);
    assert.match(refused.body.message, /DOSSIER BIS.*CONVOI/);
    const doc = await invoice();
    await send(doc.id);
    assert.equal(remoteOf(doc.id).length, 0);
    assert.match((await status()).problem.message, /DOSSIER BIS/);
    sim.state.company = { id: 77, name: 'CONVOI', reg_no: '000000000' };
    ok(await compta('POST', '/pennylane/test'));
    await again();
    assert.equal(remoteOf(doc.id).length, 1);
  });

  test('le jeton n’apparaît ni dans les réponses, ni en base, ni dans le journal', async () => {
    const doc = await invoice();
    sim.state.failure = (method, path) => (path === '/customer_invoices/import' ? [422, { error: `jeton ${TOKEN} refusé`, status: 422 }] : undefined);
    await send(doc.id);
    const texts = [await status(), await documents('ERROR'), await documents('SENT'), await prisma.pennylaneItem.findMany(), await prisma.appSetting.findMany(), await prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 500 })].map((x) => JSON.stringify(x));
    for (const text of texts) assert.ok(!text.includes(TOKEN));
    assert.match((await find('ERROR', doc.id)).error, /jeton \*\*\* refusé/);
    assert.ok(await prisma.auditLog.count({ where: { action: 'SEND', entity: 'PennylaneItem' } }));
  });
});
