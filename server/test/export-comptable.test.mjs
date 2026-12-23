// Export mensuel de la comptabilité (CSV + PDF dans un ZIP), et liaison Pennylane absente faute de jeton.
// Les essais se font sur mars 2019 : aucune autre donnée n'y existe.
import assert from 'node:assert/strict';
import { crc32, inflateRawSync } from 'node:zlib';
import { after, before, describe, test } from 'node:test';
import { api, device, login, pdf, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const tokens = {};
const compta = (method, path, body) => api(method, path, { token: tokens.compta, body });

before(async () => {
  await startApi({ PENNYLANE_API_TOKEN: '' });
  for (const name of ['compta', 'admin', 'exploitation', 'rh', 'parc']) tokens[name] = (await login(`${name}@convoi.example`)).accessToken;
  tokens.driver = (await login('m.martin@convoi.example', { device: device() })).accessToken;
});
after(stopApi);

/** Lit une archive ZIP : contrôle la taille et l'empreinte de chaque fichier. */
function unzip(data) {
  const end = data.lastIndexOf(Buffer.from('504b0506', 'hex'));
  const files = {};
  let at = data.readUInt32LE(end + 16);
  for (let i = 0; i < data.readUInt16LE(end + 10); i++) {
    assert.equal(data.readUInt32LE(at), 0x02014b50);
    const [method, crc, packed, size, nameLength, offset] = [data.readUInt16LE(at + 10), data.readUInt32LE(at + 16), data.readUInt32LE(at + 20), data.readUInt32LE(at + 24), data.readUInt16LE(at + 28), data.readUInt32LE(at + 42)];
    const name = data.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    assert.equal(data.readUInt32LE(offset), 0x04034b50);
    const start = offset + 30 + data.readUInt16LE(offset + 26);
    const raw = data.subarray(start, start + packed);
    const content = method ? inflateRawSync(raw) : raw;
    assert.equal(content.length, size, name);
    assert.equal(crc32(content), crc, name);
    files[name] = content;
    at += 46 + nameLength;
  }
  return files;
}
const rows = (content) => content.toString('utf8').replace('\ufeff', '').trim().split('\r\n').map((line) => line.split(';'));

describe('sans jeton Pennylane', () => {
  test('le module reste masqué, tout le reste fonctionne', async () => {
    assert.deepEqual(ok(await compta('GET', '/pennylane/status')), { available: false });
    for (const [method, path, token, body] of [['GET', '/pennylane/documents', 'compta'], ['POST', '/pennylane/test', 'compta'], ['POST', '/pennylane/send', 'compta', { all: true }], ['POST', '/pennylane/run', 'compta'], ['PUT', '/pennylane/settings', 'admin', { enabled: true, automatic: true, charges: true, startOn: '2026-01-01' }]]) {
      assert.equal((await api(method, path, { token: tokens[token], body })).status, 404, path);
    }
    assert.equal(await prisma.pennylaneItem.count(), 0);
  });
});

describe('export mensuel', () => {
  let invoice, note, charge;

  before(async () => {
    const client = ok(await compta('POST', '/clients', { name: `=Client; "export" ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' }), 201);
    const issue = async (id) => ok(await compta('POST', `/invoices/${id}/issue`));
    const lines = [{ designation: 'Transport', quantity: 1, unitPriceHt: 1000, vatRate: 20 }, { designation: 'Repas', quantity: 1, unitPriceHt: 100, vatRate: 10 }];
    invoice = await issue(ok(await compta('POST', '/invoices', { clientId: client.id, lines }), 201).id);
    note = await issue(ok(await compta('POST', `/invoices/${invoice.id}/credit-notes`, { reason: 'Remise', lines: [{ designation: 'Remise', quantity: 1, unitPriceHt: 50, vatRate: 20 }] }), 201).id);
    ok(await compta('POST', `/invoices/${invoice.id}/payments`, { amount: 300.5, paidOn: '2019-03-20', method: 'Virement' }), 201);
    await prisma.invoice.updateMany({ where: { id: { in: [invoice.id, note.id] } }, data: { issueDate: new Date('2019-03-31') } });
    const natures = ok(await compta('GET', '/charge-natures'));
    const add = async (fields, file) => {
      const form = new FormData();
      for (const [k, v] of Object.entries({ spentOn: '2019-03-01', natureId: natures[0].id, supplier: 'Café de la Gare', amountTtcCents: 2_200, vatCents: 200, payment: 'CARD', paidBy: 'Société', ...fields })) form.append(k, String(v));
      if (file) form.append('file', new Blob([PNG], { type: 'image/png' }), 'ticket.png');
      return ok(await api('POST', '/charges', { token: tokens.compta, form }), 201);
    };
    charge = await add({}, true);
    await add({ supplier: 'Sans ticket', amountTtcCents: 500, vatCents: 0 });
    const cancelled = await add({ supplier: 'Annulée' });
    ok(await compta('POST', `/charges/${cancelled.id}/cancel`, { reason: 'Erreur' }));
    await add({ supplier: 'Avril', spentOn: '2019-04-01' });
  });

  test('COMPTA et SUPER_ADMIN seulement ; mois contrôlé', async () => {
    for (const path of ['/accounting-export?month=2019-03', '/accounting-export/summary?month=2019-03']) {
      for (const name of ['exploitation', 'rh', 'parc', 'driver']) assert.equal((await api('GET', path, { token: tokens[name] })).status, 403, name);
      assert.equal((await api('GET', path)).status, 401);
    }
    assert.equal((await compta('GET', '/accounting-export?month=2019-13')).status, 400);
    assert.equal((await compta('GET', '/accounting-export')).status, 400);
  });

  test('résumé du mois', async () => {
    assert.deepEqual(ok(await compta('GET', '/accounting-export/summary?month=2019-03')), {
      month: '2019-03', invoices: 1, invoicesTtcCents: 131_000, creditNotes: 1, creditNotesTtcCents: 6_000, charges: 2, chargesTtcCents: 2_700, chargesWithoutReceipt: 1, payments: 1, paymentsCents: 30_050,
    });
  });

  test('archive : tableaux, PDF des factures et des avoirs, justificatifs en PDF', async () => {
    const files = unzip(await pdf('/accounting-export?month=2019-03', tokens.compta));
    const receipt = `charges/2019-03-01-cafedelagare-${charge.id.slice(0, 8)}.pdf`;
    assert.deepEqual(Object.keys(files), ['factures-et-avoirs.csv', 'reglements.csv', 'charges.csv', `factures/${invoice.number}.pdf`, `factures/${note.number}.pdf`, receipt]);
    assert.ok(files[`factures/${invoice.number}.pdf`].equals(await pdf(`/invoices/${invoice.id}/pdf`, tokens.compta)), 'le PDF émis, à l’identique');
    assert.ok(files[receipt].toString('latin1').startsWith('%PDF'));

    const text = files['factures-et-avoirs.csv'].toString('utf8');
    assert.match(text, new RegExp(`"'=Client; ""export"" ${run}"`), 'pas de formule exécutée par le tableur');
    const cells = (number) => text.split('\r\n').find((l) => l.startsWith(number)).split(';').slice(-15);
    // HT 20, 10, 5,5, 2,1, 0 ; TVA 20, 10, 5,5, 2,1 ; totaux ; origine ; fichier
    assert.deepEqual(cells(invoice.number).slice(1), ['1000,00', '100,00', '', '', '', '200,00', '10,00', '', '', '1100,00', '210,00', '1310,00', '', `factures/${invoice.number}.pdf`].slice(0));
    assert.deepEqual(cells(note.number).slice(1), ['-50,00', '', '', '', '', '-10,00', '', '', '', '-50,00', '-10,00', '-60,00', invoice.number, `factures/${note.number}.pdf`]);
    assert.deepEqual(rows(files['reglements.csv'])[1].filter((_, i, all) => i === 0 || i === 1 || i >= all.length - 3), ['20/03/2019', invoice.number, '300,50', 'Virement', '']);
    const charges = rows(files['charges.csv']);
    assert.equal(charges.length, 3);
    assert.deepEqual([charges[1][3], charges[1][4], charges[1][8]], ['22,00', '2,00', receipt]);
    assert.equal(charges[2][8], 'manquant');
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'EXPORT', entity: 'AccountingExport' } }));
  });

  test('mois vide : trois tableaux avec leur en-tête', async () => {
    const files = unzip(await pdf('/accounting-export?month=2018-01', tokens.compta));
    assert.deepEqual(Object.keys(files), ['factures-et-avoirs.csv', 'reglements.csv', 'charges.csv']);
    assert.equal(rows(files['charges.csv']).length, 1);
  });

  test('un fichier perdu n’empêche pas l’export : il est signalé', async () => {
    const { receipt } = await prisma.charge.findUnique({ where: { id: charge.id }, include: { receipt: true } });
    await prisma.fileAsset.update({ where: { id: receipt.id }, data: { storageKey: `perdu-${run}.png` } });
    const files = unzip(await pdf('/accounting-export?month=2019-03', tokens.compta));
    assert.match(files['FICHIERS-MANQUANTS.txt'].toString('utf8'), /charges\/2019-03-01-cafedelagare/);
    assert.ok(files[`factures/${invoice.number}.pdf`]);
  });
});
