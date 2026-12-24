// Avoirs (taux de TVA, arrondis), paiements au-dessus du dû, remboursements, tri de la liste et émissions simultanées.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { invoicePayload } from '../dist/modules/pennylane/pennylane-payload.js';
import { api, login, pdfText, prisma, run, startApi, stopApi, BASE } from './helpers.mjs';

describe('avoirs et paiements', () => {
  let compta, client;
  const ok = (response, status = 201) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body;
  };
  const line = (extra = {}) => ({ designation: 'Transport de test', quantity: 1, unitPriceHt: 100, vatRate: 20, ...extra });
  const post = (path, body) => api('POST', path, { token: compta, body });
  const get = async (path) => ok(await api('GET', path, { token: compta }), 200);
  const draft = async (...lines) => ok(await post('/invoices', { clientId: client.id, lines: lines.length ? lines : [line()] }));
  const issue = (id) => post(`/invoices/${id}/issue`);
  const invoiced = async (...lines) => ok(await issue((await draft(...lines)).id), 200);
  const credit = (id, body) => post(`/invoices/${id}/credit-notes`, { reason: 'Essai', ...body });
  const credited = async (id, body) => ok(await issue(ok(await credit(id, body)).id), 200);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  const pay = (id, amount, extra = {}) => post(`/invoices/${id}/payments`, { amount, paidOn: today, method: 'Virement', ...extra });
  const text = async (id) => pdfText(await (await fetch(`${BASE}/invoices/${id}/pdf`, { headers: { Authorization: `Bearer ${compta}` } })).arrayBuffer());

  before(async () => {
    await startApi();
    compta = (await login('compta@convoi.example')).accessToken;
    client = ok(await post('/clients', { name: `Client avoirs ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' }));
  });
  after(stopApi);

  test('un avoir reprend les taux de TVA de la facture, sans dépasser ce qui reste à chaque taux', async () => {
    const invoice = await invoiced(line({ unitPriceHt: 100 }), line({ unitPriceHt: 50, vatRate: 10 }));
    const absent = await credit(invoice.id, { lines: [line({ unitPriceHt: 10, vatRate: 5.5 })] });
    assert.equal(absent.status, 409);
    assert.match(absent.body.message, /pas de TVA à 5,5 %.*20 %, 10 %/);
    // 60 € à 10 % : sous le total de la facture, mais au-dessus des 50 € facturés à ce taux
    const above = await credit(invoice.id, { lines: [line({ unitPriceHt: 60, vatRate: 10 })] });
    assert.equal(above.status, 409);
    assert.match(above.body.message, /à 10 % \(50,00 € HT\)/);
    // Même contrôle en modifiant le brouillon, et de nouveau à l'émission si un autre avoir est passé entre-temps
    const [first, second] = [ok(await credit(invoice.id, { lines: [line({ unitPriceHt: 30, vatRate: 10 })] })), ok(await credit(invoice.id, { lines: [line({ unitPriceHt: 30, vatRate: 10 })] }))];
    assert.equal((await api('PATCH', `/invoices/${first.id}`, { token: compta, body: { lines: [line({ vatRate: 2.1 })] } })).status, 409);
    ok(await issue(first.id), 200);
    assert.equal((await issue(second.id)).status, 409);
    assert.equal(await prisma.invoice.count({ where: { creditedInvoiceId: invoice.id, status: 'ISSUED' } }), 1);
  });

  test('plusieurs avoirs partiels soldent la facture au centime, dans le PDF, la compta et Pennylane', async () => {
    // 3 x 33,33 € : TVA 20,00 € sur la facture, mais 6,67 € par avoir (20,01 € au total sans correction)
    const invoice = await invoiced(line({ quantity: 3, unitPriceHt: 33.33 }));
    assert.equal(Number(invoice.totalTtc), 119.99);
    const one = { lines: [line({ unitPriceHt: 33.33 })] };
    await credited(invoice.id, one);
    await credited(invoice.id, one);
    const last = await credited(invoice.id, one);
    const settled = await get(`/invoices/${invoice.id}`);
    assert.deepEqual([Number(settled.balanceDue), settled.paymentStatus, settled.paidAt], [0, 'CREDITED', null]);
    const sum = settled.creditNotes.reduce((total, c) => total + Math.round(Number(c.totalTtc) * 100), 0);
    assert.equal(sum, 11999);
    // Le PDF du dernier avoir s'additionne juste : 33,33 + 6,66 = 39,99
    assert.equal(Number(last.totalVat), 6.66);
    const pdf = await text(last.id);
    assert.match(pdf, /6,66/);
    assert.doesNotMatch(pdf, /6,67/);
    const row = await prisma.invoice.findUnique({ where: { id: last.id }, include: { lines: true, creditedInvoice: true } });
    const sent = invoicePayload(row, { fileId: '1', customerId: '2' });
    assert.deepEqual([sent.currency_tax, sent.invoice_lines[0].currency_tax, sent.invoice_lines[0].currency_amount, sent.currency_amount], ['-6.66', '-6.66', '-39.99', '-39.99']);
  });

  test('avoir total d’une facture à plusieurs taux et montants ronds : rien à corriger', async () => {
    const invoice = await invoiced(line({ quantity: 7, unitPriceHt: 12.35 }), line({ quantity: 3, unitPriceHt: 9.99, vatRate: 5.5 }));
    const total = await credited(invoice.id);
    assert.equal(total.totalTtc, invoice.totalTtc);
    assert.equal(total.vatRates, null);
  });

  test('facture annulée par un avoir : dite « annulée », jamais « payée », ni relancée ni à encaisser', async () => {
    const invoice = await invoiced();
    assert.ok((await get('/invoices/unpaid')).some((i) => i.id === invoice.id));
    await credited(invoice.id);
    assert.equal((await get(`/invoices/${invoice.id}`)).paymentStatus, 'CREDITED');
    assert.ok(!(await get('/invoices/unpaid')).some((i) => i.id === invoice.id));
    assert.ok(!(await get('/invoices?paymentStatus=PAID&pageSize=200')).items.some((i) => i.id === invoice.id));
  });

  test('client qui paie trop : signalé, confirmé, puis remboursé', async () => {
    const invoice = await invoiced(); // 120 €
    const refused = await pay(invoice.id, 200);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'PAYMENT_ABOVE_DUE');
    assert.match(refused.body.message, /120,00 €/);
    assert.equal((await pay(invoice.id, 10, { refund: true })).status, 409, 'rien à rembourser');

    let paid = ok(await pay(invoice.id, 200, { confirmOverpayment: true }));
    assert.deepEqual([Number(paid.balanceDue), Number(paid.paidAmount), paid.paymentStatus], [-80, 200, 'PAID']);
    assert.equal((await pay(invoice.id, 80.01, { refund: true })).status, 409);
    paid = ok(await pay(invoice.id, 80, { refund: true }));
    assert.deepEqual([Number(paid.balanceDue), Number(paid.paidAmount), paid.paymentStatus], [0, 120, 'PAID']);
    assert.deepEqual(paid.payments.map((p) => Number(p.amount)).sort((a, b) => a - b), [-80, 200]);
  });

  test('facture payée puis annulée par avoir : trop-perçu à rembourser, et le remboursement supprimé le fait revenir', async () => {
    const invoice = await invoiced();
    ok(await pay(invoice.id, 120));
    await credited(invoice.id);
    let state = await get(`/invoices/${invoice.id}`);
    assert.deepEqual([Number(state.balanceDue), state.paymentStatus], [-120, 'CREDITED']);
    state = ok(await pay(invoice.id, 120, { refund: true }));
    assert.deepEqual([Number(state.balanceDue), Number(state.paidAmount), state.paymentStatus], [0, 0, 'CREDITED']);
    const refund = state.payments.find((p) => Number(p.amount) < 0);
    state = ok(await api('DELETE', `/invoices/${invoice.id}/payments/${refund.id}`, { token: compta }), 200);
    assert.equal(Number(state.balanceDue), -120);
  });

  test('liste : brouillons en tête, puis les numéros du plus récent au plus ancien', async () => {
    const old = await draft(); // créé en premier, émis en dernier
    const [a, b] = [await invoiced(), await invoiced()];
    const waiting = await draft();
    const last = ok(await issue(old.id), 200);
    const { items } = await get('/invoices?type=INVOICE&pageSize=200');
    const firstIssued = items.findIndex((i) => i.status === 'ISSUED');
    assert.ok(items.slice(0, firstIssued).some((i) => i.id === waiting.id));
    assert.ok(items.slice(firstIssued).every((i) => i.status === 'ISSUED'));
    assert.deepEqual(items.slice(firstIssued, firstIssued + 3).map((i) => i.number), [last.number, b.number, a.number]);
  });

  test('quarante factures émises au même instant : toutes passent, numéros sans trou ni double', async () => {
    const drafts = await Promise.all(Array.from({ length: 40 }, () => draft()));
    const results = await Promise.all(drafts.map(({ id }) => issue(id)));
    assert.deepEqual([...new Set(results.map((r) => r.status))], [200], JSON.stringify(results.find((r) => r.status !== 200)?.body));
    const ranks = results.map((r) => Number(r.body.number.split('-').at(-1))).sort((x, y) => x - y);
    assert.deepEqual(ranks, ranks.map((_, i) => ranks[0] + i));
  });
});
