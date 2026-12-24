// Argent : arrondis de plusieurs avoirs partiels, montants démesurés, e-mails refusés ou sans réponse.
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { after, before, test } from 'node:test';
import { Prisma } from '@prisma/client';
import { invoicePayload } from '../dist/modules/pennylane/pennylane-payload.js';
import { vatRatesOf } from '../dist/modules/billing/totals.js';
import { allocateRevenue } from '../dist/modules/profitability/revenue.js';
import { day, officeTokens, ok } from './conducteur.mjs';
import { api, prisma, run, startApi, stopApi } from './helpers.mjs';

let token;
let clientId;
let answer; // ce que fait le serveur d'e-mails une fois le message reçu
let recipient = '250 ok'; // sa réponse à l'adresse du destinataire
let received = 0;
const smtp = createServer((socket) => {
  let content = null;
  socket.on('error', () => {});
  socket.write('220 essai\r\n');
  socket.on('data', (data) => {
    const text = data.toString('latin1');
    if (content !== null) {
      content += text;
      if (!content.endsWith('\r\n.\r\n')) return;
      content = null;
      received++;
      if (answer) setTimeout(() => socket.write(`${answer}\r\n`), 300);
      else socket.destroy();
    } else if (/^EHLO/i.test(text)) socket.write('250 essai\r\n');
    else if (/^DATA/i.test(text)) { content = ''; socket.write('354 envoyez\r\n'); }
    else if (/^RCPT/i.test(text)) socket.write(`${recipient}\r\n`);
    else if (/^QUIT/i.test(text)) socket.end('221 fin\r\n');
    else socket.write('250 ok\r\n');
  });
});

before(async () => {
  await new Promise((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  await startApi({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port) });
  token = (await officeTokens('compta')).compta;
  clientId = ok(await api('POST', '/clients', { token, body: { name: `Client limites ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon', email: `limites.${run}@exemple.test` } })).id;
});
after(async () => {
  await stopApi();
  smtp.close();
});

const line = (unitPriceHt, vatRate) => ({ designation: 'Transport', quantity: 1, unitPriceHt, vatRate });
async function invoiceOf(...lines) {
  const { id } = ok(await api('POST', '/invoices', { token, body: { clientId, lines } }));
  return ok(await api('POST', `/invoices/${id}/issue`, { token }), 200);
}
async function credit(invoice, ...lines) {
  const { id } = ok(await api('POST', `/invoices/${invoice.id}/credit-notes`, { token, body: { reason: 'Essai', lines } }));
  ok(await api('POST', `/invoices/${id}/issue`, { token }), 200);
  return prisma.invoice.findUniqueOrThrow({ where: { id }, include: { lines: true, creditedInvoice: { select: { number: true } } } });
}
const cents = (text) => Math.round(Number(text) * 100);

test('avoirs partiels à deux taux : la TVA de chaque taux retombe à zéro, pas seulement leur somme', async () => {
  const invoice = await invoiceOf(line(1.03, 20), line(1.1, 10));
  const credits = [await credit(invoice, line(0.51, 20), line(0.55, 10)), await credit(invoice, line(0.52, 20), line(0.55, 10))];
  const left = new Map(vatRatesOf(await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id }, include: { lines: true } })).map((r) => [r.rate, cents(r.vat)]));
  for (const { rate, vat } of credits.flatMap(vatRatesOf)) left.set(rate, left.get(rate) - cents(vat));
  assert.deepEqual([...left.values()], [0, 0]);
});

test('avoir qui solde après onze autres : ses lignes retombent sur son total, Pennylane peut l’accepter', async () => {
  const invoice = await invoiceOf(line(500, 20));
  for (let i = 0; i < 11; i++) await credit(invoice, line(41.67, 20));
  const last = await credit(invoice, line(20, 20), line(21.63, 20));
  const sent = invoicePayload(last, { fileId: '1', customerId: '2', creditedId: '3' });
  assert.equal(cents(sent.currency_tax), -837);
  for (const field of ['currency_tax', 'currency_amount']) assert.equal(sent.invoice_lines.reduce((sum, l) => sum + cents(l[field]), 0), cents(sent[field]), field);
});

test('avoir réparti entre trois missions : aucun centime « non rattaché »', () => {
  const row = (missionId) => ({ quantity: new Prisma.Decimal(1), unitPriceHt: new Prisma.Decimal(100), waybill: { missionId } });
  const document = { type: 'CREDIT_NOTE', clientId: 'c', client: { name: 'C' }, totalHt: new Prisma.Decimal(100), creditedInvoiceId: 'f', lines: [] };
  const { unlinkedCents, byMission } = allocateRevenue([document], new Map([['f', ['a', 'b', 'c'].map(row)]]));
  assert.equal(unlinkedCents, 0);
  assert.deepEqual([...byMission.values()].map((m) => m.cents), [-3334, -3333, -3333]);
});

test('montants démesurés : refus clair', async () => {
  const invoice = await invoiceOf(line(100, 20));
  const pay = () => api('POST', `/invoices/${invoice.id}/payments`, { token, body: { amount: 9_999_999_999, paidOn: day(0), confirmOverpayment: true } });
  ok(await pay());
  const refused = await pay();
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /trop élevé/);
  const year = await api('GET', '/cost/settings/1960305343499243006', { token });
  assert.deepEqual([year.status, year.body.message], [400, 'Nombre trop grand : vérifiez la valeur saisie']);
});

test('e-mail refusé : l’écran dit pourquoi ; un PDF trop lourd ne passera pas en réessayant', async () => {
  const invoice = await invoiceOf(line(100, 20));
  const send = () => api('POST', `/invoices/${invoice.id}/send`, { token, body: {} });
  for (const [reply, expected] of [['552 message trop gros', /trop lourd.*Téléchargez-le/], ['554 refuse', /refusé \(réponse 554\)/], ['451 plus tard', /Réessayez plus tard/]]) {
    answer = reply;
    const { status, body } = await send();
    assert.equal(status, 503);
    assert.match(body.message, expected);
  }
  assert.equal(await prisma.auditLog.count({ where: { entityId: invoice.id, action: 'SEND' } }), 0);

  recipient = '552 5.2.2 Mailbox full';
  assert.match((await send()).body.message, /boîte du destinataire est pleine/);
  recipient = '250 ok';

  answer = '250 ok';
  received = 0;
  const twice = await Promise.all([send(), send()]);
  assert.deepEqual([twice.map((a) => a.status).sort(), received], [[200, 409], 1], 'deux clics : un seul e-mail');
});

test('réponse du serveur d’e-mails perdue : l’envoi est noté « sans confirmation », le devis ne se modifie plus', async () => {
  answer = null;
  const invoice = await invoiceOf(line(100, 20));
  const quote = ok(await api('POST', '/quotes', { token, body: { clientId, validUntil: day(30), lines: [line(100, 20)] } }));
  for (const [path, id] of [['invoices', invoice.id], ['quotes', quote.id]]) {
    const { status, body } = await api('POST', `/${path}/${id}/send`, { token, body: {} });
    assert.deepEqual([status, body.code], [503, 'MAIL_UNCONFIRMED']);
    const { after: trace } = await prisma.auditLog.findFirstOrThrow({ where: { entityId: id, action: 'SEND' } });
    assert.equal(trace.confirmed, false);
  }
  assert.equal(ok(await api('GET', `/quotes/${quote.id}`, { token })).status, 'SENT');
});

test('devis pendant son envoi : rien ne change entre ce que le client reçoit et ce que le logiciel garde', async () => {
  answer = '250 ok';
  const { id } = ok(await api('POST', '/quotes', { token, body: { clientId, validUntil: day(30), lines: [line(100, 20)] } }));
  const sending = api('POST', `/quotes/${id}/send`, { token, body: {} });
  const count = received;
  while (received === count) await new Promise((resolve) => setTimeout(resolve, 10)); // le serveur d'e-mails a tout reçu, il répond 300 ms après
  const [edited, status] = await Promise.all([
    api('PATCH', `/quotes/${id}`, { token, body: { lines: [line(999, 20)] } }),
    api('POST', `/quotes/${id}/status`, { token, body: { status: 'SENT' } }),
  ]);
  assert.deepEqual([edited.status, status.status], [409, 409]);
  assert.match(edited.body.message, /en cours d’envoi/);
  ok(await sending);
  const kept = ok(await api('GET', `/quotes/${id}`, { token }));
  assert.deepEqual([kept.status, Number(kept.totalHt)], ['SENT', 100]);
});
