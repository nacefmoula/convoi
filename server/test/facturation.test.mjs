// Facturation : numérotation sans trou et droits d'accès.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const scan = () => new Blob([readFileSync(new URL('../prisma/demo/cmr-1050-1.jpg', import.meta.url))]);

describe('facturation', () => {
  let compta, exploitation, rh, parc, alice, bruno, client;

  const ok = (response, status = 201) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body;
  };
  const line = (extra = {}) => ({ designation: 'Transport de test', quantity: 1, unitPriceHt: 100, vatRate: 20, ...extra });
  const draft = async (...lines) =>
    ok(await api('POST', '/invoices', { token: compta, body: { clientId: client.id, lines: lines.length ? lines : [line()] } }));
  const issue = (id) => api('POST', `/invoices/${id}/issue`, { token: compta });
  const rank = ({ number }) => Number(number.split('-').at(-1));
  const credit = async (id, body) => ok(await api('POST', `/invoices/${id}/credit-notes`, { token: compta, body }));

  async function sendWaybill(driver, fields = {}, files = { pages: 1 }) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    for (const [key, count] of Object.entries(files)) {
      for (let i = 0; i < count; i++) form.append(key, scan(), `${key}-${i}.jpg`);
    }
    return api('POST', '/me/waybills', { token: driver.token, form });
  }
  const attach = (id, token = exploitation) =>
    api('POST', `/waybills/${id}/assign`, { token, body: { clientId: client.id } });

  before(async () => {
    await startApi();
    const office = ['compta', 'exploitation', 'rh', 'parc'].map((name) => login(`${name}@convoi.example`));
    [compta, exploitation, rh, parc] = (await Promise.all(office)).map((session) => session.accessToken);
    const newDriver = async (name) => {
      const email = `${name}.fact.${run}@convoi.example`;
      const body = { email, firstName: name, lastName: 'Facturation' };
      const { activationCode } = ok(await api('POST', '/drivers', { token: exploitation, body }));
      await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } });
      return { token: (await login(email, { device: device(`fact-${name}-${run}`) })).accessToken };
    };
    [alice, bruno] = await Promise.all(['alice', 'bruno'].map(newDriver));
    const body = { name: `Client ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' };
    client = ok(await api('POST', '/clients', { token: compta, body }));
  });

  after(stopApi);

  test('lettre de voiture renvoyée après une coupure : une seule au bureau ; rescannée, elle est signalée', async () => {
    const boxes = async () => ok(await api('GET', '/waybills?status=TO_ASSIGN&pageSize=200', { token: exploitation }), 200).items;
    const number = `LV-${run}`;
    const fields = { number, clientHint: 'Client', hasReserve: 'false', requestId: crypto.randomUUID() };
    const first = ok(await sendWaybill(alice, fields));
    const again = ok(await sendWaybill(alice, fields));
    assert.equal(again.id, first.id, 'le renvoi rend la lettre déjà reçue');
    assert.ok(!('requestId' in first));
    // Cinq envois au même instant : une seule lettre, et aucun conducteur n'obtient celle d'un autre
    const burst = { ...fields, number: `LV2-${run}`, requestId: crypto.randomUUID() };
    const ids = (await Promise.all(Array.from({ length: 5 }, () => sendWaybill(alice, burst)))).map((r) => ok(r).id);
    assert.equal(new Set(ids).size, 1);
    assert.notEqual(ok(await sendWaybill(bruno, { ...burst, number: `LV3-${run}` })).id, ids[0]);
    assert.equal((await boxes()).filter((w) => w.number === number).length, 1);
    assert.deepEqual((await boxes()).find((w) => w.id === first.id).twins, []);
    assert.equal((await sendWaybill(alice, { ...fields, requestId: 'x' })).status, 400);

    // Rescannée au lieu d'être renvoyée : deux lettres, signalées au bureau des deux côtés
    const twin = ok(await sendWaybill(alice, { ...fields, number: ` ${number.toLowerCase()} `, requestId: crypto.randomUUID() }));
    const list = await boxes();
    assert.deepEqual(list.find((w) => w.id === first.id).twins.map((t) => t.id), [twin.id]);
    assert.deepEqual(ok(await api('GET', `/waybills/${twin.id}`, { token: compta }), 200).twins.map((t) => t.id), [first.id]);
    // Même numéro chez un autre conducteur, sans mission commune : ce n'est pas un doublon
    const other = ok(await sendWaybill(bruno, { number, clientHint: 'Autre' }));
    assert.deepEqual(ok(await api('GET', `/waybills/${other.id}`, { token: exploitation }), 200).twins, []);

    // Numéro facultatif : sans lui, même mission et même conducteur suffisent (les autres cas : lettres-doublons.test.mjs)
    const { driverId } = await prisma.waybill.findUniqueOrThrow({ where: { id: first.id } });
    const place = { pickupAddress: 'a', pickupCity: 'Lyon', deliveryAddress: 'b', deliveryCity: 'Dijon', pickupAt: new Date(), deliveryAt: new Date() };
    const mission = await prisma.mission.create({ data: { ...place, reference: `LV-${run}-M`, clientId: client.id, driverId, status: 'IN_PROGRESS' } });
    const at = (minutes) => new Date(Date.now() - minutes * 60_000);
    const letter = (data) => prisma.waybill.create({ data: { driverId, missionId: mission.id, status: 'TO_ASSIGN', numberKey: data.number?.toLowerCase().replace('-', ''), ...data } });
    const [bare, rescanned, numbered] = [await letter({ scannedAt: at(300) }), await letter({ number: `LV9-${run}`, scannedAt: at(290) }), await letter({ number: `LV8-${run}`, scannedAt: at(285) })];
    const twinsOf = async ({ id }) => ok(await api('GET', `/waybills/${id}`, { token: exploitation }), 200).twins.map((t) => t.id);
    assert.deepEqual(await twinsOf(bare), [rescanned.id, numbered.id]);
    assert.deepEqual(await twinsOf(rescanned), [bare.id], 'deux numéros différents : deux lettres');
  });

  test('le numéro est attribué à l’émission, sans trou, même en simultané et après des échecs', async () => {
    const first = ok(await issue((await draft()).id), 200);
    assert.match(first.number, /^F-\d{4}-\d{4,}$/);

    const drafts = await Promise.all(Array.from({ length: 6 }, () => draft()));
    assert.ok(drafts.every((d) => d.number === null && d.status === 'DRAFT'));

    // Ni un brouillon supprimé, ni une émission refusée ne consomment de numéro
    ok(await api('DELETE', `/invoices/${(await draft()).id}`, { token: compta }), 204);
    const free = await draft(line({ unitPriceHt: 0 }));
    const exempt = await draft(line({ vatRate: 0 }));
    const results = await Promise.all([...drafts, free, exempt].map((d) => issue(d.id)));
    assert.deepEqual(results.slice(6).map((r) => r.status), [400, 400]);

    const numbers = results.slice(0, 6).map((r) => rank(ok(r, 200))).sort((a, b) => a - b);
    assert.deepEqual(numbers, Array.from({ length: 6 }, (_, i) => rank(first) + 1 + i));
  });

  test('une même facture émise deux fois en même temps ne prend qu’un numéro', async () => {
    const { id } = await draft();
    const results = await Promise.all([issue(id), issue(id), issue(id)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    const issued = results.find((r) => r.status === 200).body;
    assert.equal(rank(ok(await issue((await draft()).id), 200)), rank(issued) + 1);
  });

  test('une facture émise ne se modifie pas ; les avoirs ont leur série et ne la dépassent pas', async () => {
    const invoice = ok(await issue((await draft()).id), 200);
    assert.equal((await api('PATCH', `/invoices/${invoice.id}`, { token: compta, body: { lines: [line()] } })).status, 409);
    assert.equal((await api('DELETE', `/invoices/${invoice.id}`, { token: compta })).status, 409);

    const partial = await credit(invoice.id, { reason: 'Geste commercial', lines: [line({ unitPriceHt: 40 })] });
    const total = await credit(invoice.id, { reason: 'Annulation' });
    const avoir = ok(await issue(partial.id), 200);
    assert.match(avoir.number, /^AV-\d{4}-\d{4,}$/);
    assert.equal((await issue(total.id)).status, 409);

    const rest = await credit(invoice.id, { reason: 'Annulation du reste', lines: [line({ unitPriceHt: 60 })] });
    assert.equal(rank(ok(await issue(rest.id), 200)), rank(avoir) + 1);
    assert.equal(Number(ok(await api('GET', `/invoices/${invoice.id}`, { token: compta }), 200).balanceDue), 0);
    assert.equal(rank(ok(await issue((await draft()).id), 200)), rank(invoice) + 1);
  });

  test('une lettre de voiture ne se facture qu’une fois, et son scan est joint au PDF', async () => {
    const waybill = ok(await sendWaybill(alice, { number: 'T-1' }, { pages: 2, cargo: 1 }));
    const fromWaybills = () => api('POST', '/invoices/from-waybills', { token: compta, body: { waybillIds: [waybill.id] } });
    assert.equal((await fromWaybills()).status, 400); // pas encore affectée
    ok(await attach(waybill.id), 200);

    const results = await Promise.all([fromWaybills(), fromWaybills()]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const invoice = results.find((r) => r.status === 201).body;
    assert.equal((await issue(invoice.id)).status, 400); // prix manquant
    assert.equal((await attach(waybill.id)).status, 409);

    const lines = [line({ waybillId: waybill.id })];
    ok(await api('PATCH', `/invoices/${invoice.id}`, { token: compta, body: { lines } }), 200);
    const issued = ok(await issue(invoice.id), 200);
    const response = await fetch(`http://127.0.0.1:${process.env.TEST_PORT ?? 3999}/api/files/${issued.pdfId}`, {
      headers: { Authorization: `Bearer ${compta}` },
    });
    const pdf = await PDFDocument.load(await response.arrayBuffer());
    assert.equal(pdf.getPageCount(), 3); // la facture et les deux pages, sans la photo du chargement

    // Après un avoir total, elle peut être facturée de nouveau
    ok(await issue((await credit(invoice.id, { reason: 'Erreur' })).id), 200);
    ok(await fromWaybills());
  });

  test('factures, devis et clients : droits par rôle', async () => {
    const invoice = ok(await issue((await draft()).id), 200);
    const quoteBody = { clientId: client.id, lines: [line()] };
    const quote = ok(await api('POST', '/quotes', { token: compta, body: quoteBody }));

    for (const token of [exploitation, rh, parc, alice.token]) {
      const refused = await Promise.all([
        api('GET', '/invoices', { token }),
        api('GET', `/invoices/${invoice.id}`, { token }),
        api('GET', `/invoices/${invoice.id}/pdf`, { token }),
        api('GET', `/files/${invoice.pdfId}`, { token }),
        api('POST', '/invoices', { token, body: quoteBody }),
        api('POST', `/invoices/${invoice.id}/issue`, { token }),
        api('POST', `/invoices/${invoice.id}/payments`, { token, body: { amount: 1, paidOn: '2026-01-01' } }),
        api('GET', '/quotes', { token }),
        api('POST', `/quotes/${quote.id}/convert`, { token }),
        api('POST', '/clients', { token, body: { name: 'X', address: 'X', postalCode: 'X', city: 'X' } }),
        api('PATCH', `/clients/${client.id}`, { token, body: { name: 'X' } }),
      ]);
      assert.deepEqual(refused.map((r) => r.status), refused.map(() => 403));
    }
    assert.equal((await api('GET', '/invoices')).status, 401);

    const readers = [[exploitation, 200], [compta, 200], [rh, 403], [parc, 403], [alice.token, 403]];
    for (const [token, status] of readers) {
      assert.equal((await api('GET', `/clients/${client.id}`, { token })).status, status);
      assert.equal((await api('GET', '/waybills', { token })).status, status);
    }
  });

  test('délai de paiement : 30 jours au plus', async () => {
    const update = (paymentTermsDays) => api('PATCH', `/clients/${client.id}`, { token: compta, body: { paymentTermsDays } });
    assert.equal((await update(31)).status, 400);
    ok(await update(30), 200);
    const contract = { number: `CT-${run}`, clientId: client.id, startDate: '2026-01-01' };
    const form = new FormData();
    for (const [key, value] of Object.entries({ ...contract, paymentTermsDays: 45 })) form.append(key, value);
    assert.equal((await api('POST', '/contracts', { token: compta, form })).status, 400);

    const { issueDate, dueDate } = ok(await issue((await draft()).id), 200);
    assert.equal((new Date(dueDate) - new Date(issueDate)) / 86_400_000, 30);
  });

  test('mentions légales : modifiables par le SUPER_ADMIN seulement, et auditées', async () => {
    const admin = (await login('admin@convoi.example')).accessToken;
    const patch = (body, token = admin) => api('PATCH', '/settings/company', { token, body });
    for (const token of [compta, exploitation, rh, parc, alice.token]) {
      assert.equal((await patch({ capital: '1 €' }, token)).status, 403);
      assert.equal((await api('GET', '/settings/company', { token })).status, 403);
    }
    for (const body of [{ siret: '123' }, { iban: 'FR7612345' }, { inconnu: 'x' }]) assert.equal((await patch(body)).status, 400);
    assert.match(String((await patch({ iban: 'FR7612345' })).body.message), /IBAN invalide/);

    const changed = ok(await patch({ capital: '10 000 €', iban: 'FR14 2004 1010 0505 0001 3M02 606' }), 200);
    assert.deepEqual([changed.capital, changed.iban], ['10 000 €', 'FR1420041010050500013M02606']);
    assert.deepEqual([changed.name, changed.siret, changed.recoveryFee], ['CONVOI', 'À COMPLÉTER', '40 €']);
    const { items } = ok(await api('GET', '/audit-logs?entity=AppSetting&entityId=company', { token: admin }), 200);
    assert.equal(items[0].after.value.capital, '10 000 €');

    // Un champ vide revient à sa valeur par défaut
    assert.equal(ok(await patch({ capital: '', iban: '' }), 200).iban, 'À COMPLÉTER');
  });

  test('un conducteur ne voit que ses lettres de voiture, sans la facturation', async () => {
    const waybill = ok(await sendWaybill(alice));
    const file = waybill.pages[0].fileId;
    assert.ok(!('invoiced' in waybill) && !('invoiceLines' in waybill));

    assert.equal((await api('GET', `/me/waybills/${waybill.id}`, { token: alice.token })).status, 200);
    assert.equal((await api('GET', `/me/waybills/${waybill.id}`, { token: bruno.token })).status, 404);
    for (const [token, status] of [[alice.token, 200], [bruno.token, 403], [exploitation, 200], [compta, 200], [rh, 403], [parc, 403]]) {
      assert.equal((await api('GET', `/files/${file}`, { token })).status, status);
    }
    for (const token of [compta, rh, parc, alice.token]) assert.equal((await attach(waybill.id, token)).status, 403);

    // Une réserve exige un motif et une photo
    assert.equal((await sendWaybill(alice, { hasReserve: 'true' }, { pages: 1, reserve: 1 })).status, 400);
    assert.equal((await sendWaybill(alice, { hasReserve: 'true', reserveReason: 'Choc' })).status, 400);
    ok(await sendWaybill(alice, { hasReserve: 'true', reserveReason: 'Choc' }, { pages: 1, reserve: 1 }));
  });
});
