// Charges de la société : droits, champs, doublons, justificatif, annulation tracée, totaux, export CSV,
// et surtout le résultat de gestion : une charge déjà comprise dans les frais de structure n'est jamais comptée deux fois.
// Les essais se font sur des jours de 2019 : aucune autre donnée n'y existe.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, test, before, after } from 'node:test';
import { api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const tokens = {};
let natures;
const nature = (label) => natures.find((n) => n.label === label).id;

before(async () => {
  await startApi();
  for (const name of ['compta', 'admin', 'exploitation', 'rh', 'parc']) tokens[name] = (await login(`${name}@convoi.example`)).accessToken;
  tokens.driver = (await login('m.martin@convoi.example', { device: device() })).accessToken;
  natures = ok(await api('GET', '/charge-natures', { token: tokens.compta }));
});
after(stopApi);

/** Envoi comme l'écran : formulaire avec justificatif facultatif. */
function send(fields = {}, { file, token = tokens.compta, method = 'POST', path = '/charges', base = true } = {}) {
  const form = new FormData();
  const all = base ? { spentOn: '2019-03-04', natureId: nature('Fournitures'), supplier: `Papeterie ${run}`, amountTtcCents: 12_000, payment: 'CARD', paidBy: 'Société', ...fields } : fields;
  for (const [key, value] of Object.entries(all)) if (value !== undefined) form.append(key, String(value));
  if (file) form.append('file', new Blob([file.data ?? PNG], { type: file.type ?? 'image/png' }), file.name ?? 'ticket.png');
  return api(method, path, { token, form });
}
const create = async (fields, options) => ok(await send(fields, options), 201);
const patch = (id, fields, options) => send(fields, { ...options, method: 'PATCH', path: `/charges/${id}`, base: false });
const list = async (query = '') => ok(await api('GET', `/charges?pageSize=100&${query}`, { token: tokens.compta }));
const profit = async (date) => ok(await api('GET', `/profitability?period=day&date=${date}`, { token: tokens.compta }));

describe('droits', () => {
  test('COMPTA et SUPER_ADMIN seulement, sur chaque route ; justificatif compris', async () => {
    const charge = await create({ supplier: 'Droits', amountTtcCents: 1_111 }, { file: {} });
    const routes = [
      ['GET', '/charges'], ['GET', '/charges/checks'], ['GET', '/charges/totals?year=2019'], ['GET', '/charges/export'], ['GET', `/charges/${charge.id}`],
      ['POST', '/charges'], ['PATCH', `/charges/${charge.id}`], ['POST', `/charges/${charge.id}/cancel`],
      ['GET', '/charge-natures'], ['POST', '/charge-natures'], ['PATCH', `/charge-natures/${nature('Repas')}`], ['GET', `/files/${charge.receipt.id}`],
    ];
    for (const [method, path] of routes) {
      for (const name of ['exploitation', 'rh', 'parc', 'driver']) assert.equal((await api(method, path, { token: tokens[name], body: method === 'GET' ? undefined : {} })).status, 403, `${method} ${path} : ${name}`);
      assert.equal((await api(method, path)).status, 401, `${method} ${path} sans connexion`);
    }
    for (const name of ['compta', 'admin']) for (const [, path] of routes.filter(([m]) => m === 'GET')) assert.equal((await api('GET', path, { token: tokens[name] })).status, 200, `${name} ${path}`);
  });
});

describe('saisie', () => {
  test('sept natures par défaut, toutes comprises dans les frais de structure', () => {
    assert.deepEqual(natures.map((n) => n.label), ['Repas', 'Sortie', 'Déplacement', 'Fournitures', 'Téléphone', 'Abonnement', 'Autre']);
    assert.ok(natures.every((n) => n.inStructure && n.active));
  });

  test('tous les champs sont gardés, en centimes', async () => {
    const charge = await create({ supplier: '  Café de la Gare  ', amountTtcCents: 4_590, vatCents: 418, payment: 'CASH', paidBy: 'Gérance', comment: 'Déjeuner client' }, { file: {} });
    assert.equal(charge.spentOn.slice(0, 10), '2019-03-04');
    assert.deepEqual([charge.supplier, charge.amountTtcCents, charge.vatCents, charge.payment, charge.paidBy, charge.comment], ['Café de la Gare', 4_590, 418, 'CASH', 'Gérance', 'Déjeuner client']);
    assert.equal(charge.receipt.mimeType, 'image/png');
    assert.equal(charge.missingReceipt, false);
    assert.ok(charge.createdBy.lastName);
  });

  test('saisies refusées', async () => {
    const refused = async (fields, message) => {
      const res = await send(fields);
      assert.equal(res.status, 400, JSON.stringify([fields, res.body]));
      if (message) assert.match(JSON.stringify(res.body.message), message);
    };
    await refused({ amountTtcCents: 0 });
    await refused({ amountTtcCents: 12.5 });
    await refused({ amountTtcCents: 'abc' });
    await refused({ vatCents: 12_000 }, /TVA/);
    await refused({ vatCents: -1 });
    await refused({ supplier: '  ' });
    await refused({ supplier: '...' }, /fournisseur/);
    await refused({ paidBy: '' });
    await refused({ payment: 'BITCOIN' });
    await refused({ spentOn: '2019-02-30' });
    await refused({ spentOn: '2099-01-01' }, /futur/);
    await refused({ natureId: '00000000-0000-4000-8000-000000000000' }, /inconnue/);
  });

  test('« Autre » exige un commentaire, à la création comme à la modification', async () => {
    const res = await send({ natureId: nature('Autre') });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /commentaire/);
    assert.equal((await send({ natureId: nature('Autre'), comment: '   ' })).status, 400);
    const charge = await create({ natureId: nature('Autre'), comment: 'Timbre fiscal', amountTtcCents: 2_222 });
    assert.equal((await patch(charge.id, { comment: '' })).status, 400);
    assert.equal(ok(await patch(charge.id, { natureId: nature('Repas'), comment: '' })).comment, null);
  });

  test('le même envoi répété ne crée qu’une charge', async () => {
    const requestId = '3f0c6a4e-7b1d-4c43-9f1e-0d8a5b2c7e11';
    // Plusieurs séries : selon l'instant, le second envoi bute sur l'identifiant ou sur le contrôle des doublons
    for (let i = 0; i < 12; i++) {
      const twice = { requestId: randomUUID(), supplier: 'Double clic', amountTtcCents: 5_000 + i };
      const [first, second] = await Promise.all([send(twice), wait(i).then(() => send(twice))]);
      assert.equal(ok(first, 201).id, ok(second, 201).id);
    }
    const [a, b] = await Promise.all([send({ requestId, supplier: 'Rejeu', amountTtcCents: 777 }), send({ requestId, supplier: 'Rejeu', amountTtcCents: 777 })]);
    const c = await create({ requestId, supplier: 'Rejeu', amountTtcCents: 777 });
    assert.equal(ok(a, 201).id, ok(b, 201).id);
    assert.equal(c.id, a.body.id);
    assert.equal((await list('q=rejeu')).total, 1);
  });
});

describe('justificatif', () => {
  test('manquant : signalé, puis ajouté ; remplacé : l’ancien fichier reste tracé', async () => {
    const before = ok(await api('GET', '/charges/checks', { token: tokens.compta }));
    const charge = await create({ supplier: 'Sans ticket', amountTtcCents: 3_333 });
    assert.equal(charge.missingReceipt, true);
    assert.equal(ok(await api('GET', '/charges/checks', { token: tokens.compta })).noReceipt, before.noReceipt + 1);
    assert.ok((await list('check=NO_RECEIPT')).items.some((c) => c.id === charge.id));
    const withPhoto = ok(await patch(charge.id, {}, { file: {} }));
    assert.equal(withPhoto.missingReceipt, false);
    assert.ok(!(await list('check=NO_RECEIPT')).items.some((c) => c.id === charge.id));
    const withPdf = ok(await patch(charge.id, {}, { file: { data: PDF, type: 'application/pdf', name: 'facture.pdf' } }));
    assert.equal(withPdf.receipt.mimeType, 'application/pdf');
    assert.ok(await prisma.fileAsset.findUnique({ where: { id: withPhoto.receipt.id } }), 'l’ancien justificatif n’est pas effacé');
    const logs = await prisma.auditLog.findMany({ where: { entity: 'Charge', entityId: charge.id, action: 'UPDATE' }, orderBy: { createdAt: 'desc' } });
    assert.equal(logs[0].before.receiptId, withPhoto.receipt.id);
  });

  test('ni WEBP, ni fichier déguisé', async () => {
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([20, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(16)]);
    assert.equal((await send({ supplier: 'Webp' }, { file: { data: webp, type: 'image/webp', name: 'a.webp' } })).status, 400);
    assert.equal((await send({ supplier: 'Faux' }, { file: { data: Buffer.from('<script>alert(1)</script>'), name: 'a.png' } })).status, 400);
    assert.equal((await list('q=webp')).total + (await list('q=faux')).total, 0, 'rien n’est enregistré');
  });
});

describe('doublon probable', () => {
  test('même date, montant et fournisseur (accents et majuscules ignorés) : confirmation demandée, puis plus d’alerte', async () => {
    const first = await create({ supplier: 'Hôtel du Rhône', amountTtcCents: 8_900 }, { file: {} });
    const twin = { supplier: 'HOTEL DU RHONE.', amountTtcCents: 8_900 };
    const refused = await send(twin);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'CHARGE_DUPLICATE');
    assert.match(refused.body.message, /Hôtel du Rhône/);
    // Date, montant ou fournisseur différent : pas un doublon
    for (const other of [{ ...twin, spentOn: '2019-03-05' }, { ...twin, amountTtcCents: 8_901 }, { ...twin, supplier: 'Hôtel de la Saône' }]) await create(other);
    const second = await create({ ...twin, confirmDuplicate: true });
    assert.equal(second.duplicate, false, 'confirmé : plus signalé');
    assert.equal(ok(await api('GET', `/charges/${first.id}`, { token: tokens.compta })).duplicate, false);
  });

  test('deux charges jumelles arrivées sans vérification sont signalées ; en annuler une suffit', async () => {
    const a = await create({ supplier: 'Jumelles', amountTtcCents: 6_100 }, { file: {} });
    const { id: _i, createdAt: _c, updatedAt: _u, receiptId: _r, requestId: _q, ...row } = await prisma.charge.findUnique({ where: { id: a.id } });
    const b = await prisma.charge.create({ data: row });
    const checks = ok(await api('GET', '/charges/checks', { token: tokens.compta }));
    assert.equal(checks.duplicates, 2);
    const flagged = await list('check=DUPLICATE');
    assert.deepEqual(flagged.items.map((c) => c.id).sort(), [a.id, b.id].sort());
    assert.ok(flagged.items.every((c) => c.duplicate));
    assert.equal(checks.total, (await list('check=ANY')).total, 'une charge sans justificatif ET en double compte une fois');
    assert.equal(ok(await api('GET', `/charges/${a.id}`, { token: tokens.compta })).twins[0].id, b.id);
    ok(await api('POST', `/charges/${b.id}/cancel`, { token: tokens.compta, body: { reason: 'Saisie deux fois' } }));
    assert.equal(ok(await api('GET', '/charges/checks', { token: tokens.compta })).duplicates, 0);
  });

  test('une modification qui crée un doublon demande la même confirmation', async () => {
    await create({ supplier: 'Garage Bleu', amountTtcCents: 5_000 });
    const other = await create({ supplier: 'Garage Bleu', amountTtcCents: 5_100 });
    assert.equal((await patch(other.id, { amountTtcCents: 5_000 })).body.code, 'CHARGE_DUPLICATE');
    assert.equal(ok(await patch(other.id, { comment: 'Pneu' })).comment, 'Pneu', 'un autre champ ne demande rien');
    assert.equal(ok(await patch(other.id, { amountTtcCents: 5_000, confirmDuplicate: true })).amountTtcCents, 5_000);
  });
});

describe('annulation', () => {
  test('jamais de suppression : motif obligatoire, charge gardée, journal d’audit', async () => {
    const charge = await create({ supplier: 'À annuler', amountTtcCents: 9_999 });
    assert.equal((await api('DELETE', `/charges/${charge.id}`, { token: tokens.admin })).status, 404, 'aucune route de suppression');
    assert.equal((await api('POST', `/charges/${charge.id}/cancel`, { token: tokens.compta, body: { reason: '  ' } })).status, 400);
    const cancelled = ok(await api('POST', `/charges/${charge.id}/cancel`, { token: tokens.compta, body: { reason: 'Erreur de fournisseur' } }));
    assert.equal(cancelled.cancelReason, 'Erreur de fournisseur');
    assert.ok(cancelled.cancelledAt && cancelled.cancelledBy.lastName);
    assert.equal((await api('POST', `/charges/${charge.id}/cancel`, { token: tokens.compta, body: { reason: 'Encore' } })).status, 409);
    assert.equal((await patch(charge.id, { amountTtcCents: 1 })).status, 409, 'une charge annulée ne se modifie plus');
    assert.ok(!(await list('q=annuler')).total);
    assert.equal((await list('q=annuler&status=CANCELLED')).total, 1);
    assert.equal((await list('q=annuler&status=ALL')).total, 1);
    const logs = await prisma.auditLog.findMany({ where: { entity: 'Charge', entityId: charge.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(logs.map((l) => l.action), ['CREATE', 'UPDATE']);
    assert.equal(logs[1].after.cancelReason, 'Erreur de fournisseur');
    // La base refuse elle aussi une annulation sans motif
    await assert.rejects(prisma.charge.update({ where: { id: charge.id }, data: { cancelReason: null } }));
  });
});

describe('natures', () => {
  test('ajoutée, renommée, retirée de la liste ; jamais deux fois le même nom', async () => {
    const created = ok(await api('POST', '/charge-natures', { token: tokens.compta, body: { label: `Cadeaux ${run}` } }), 201);
    assert.equal(created.inStructure, true, 'comprise dans les frais de structure par défaut');
    assert.equal((await api('POST', '/charge-natures', { token: tokens.compta, body: { label: `CADEAUX ${run}` } })).status, 409);
    assert.equal((await api('PATCH', `/charge-natures/${created.id}`, { token: tokens.compta, body: { label: 'repas' } })).status, 409);
    const charge = await create({ natureId: created.id, supplier: 'Fleuriste' });
    const off = ok(await api('PATCH', `/charge-natures/${created.id}`, { token: tokens.compta, body: { active: false } }));
    assert.deepEqual([off.active, off.used], [false, 1]);
    assert.equal((await send({ natureId: created.id, supplier: 'Autre fleuriste' })).status, 400, 'une nature retirée n’est plus proposée');
    ok(await patch(charge.id, { comment: 'Une ancienne charge garde sa nature' }));
    assert.equal((await api('PATCH', `/charge-natures/${created.id}`, { token: tokens.compta, body: { active: null } })).status, 400);
    assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'ChargeNature', entityId: created.id, action: 'UPDATE' } }));
  });
});

describe('filtres, totaux et export', () => {
  test('les filtres et les totaux par mois et par nature tombent juste ; les annulées sont exclues', async () => {
    const fields = { supplier: 'Totaux SARL', comment: 'année 2018' };
    await create({ ...fields, spentOn: '2018-01-31', natureId: nature('Repas'), amountTtcCents: 1_001, vatCents: 91 });
    await create({ ...fields, spentOn: '2018-02-01', natureId: nature('Repas'), amountTtcCents: 2_002 });
    await create({ ...fields, spentOn: '2018-12-31', natureId: nature('Téléphone'), amountTtcCents: 3_003, vatCents: 500, payment: 'DIRECT_DEBIT' });
    const wrong = await create({ ...fields, spentOn: '2018-12-30', natureId: nature('Téléphone'), amountTtcCents: 50_000 });
    ok(await api('POST', `/charges/${wrong.id}/cancel`, { token: tokens.compta, body: { reason: 'Erreur' } }));

    const totals = ok(await api('GET', '/charges/totals?year=2018', { token: tokens.compta }));
    assert.equal(totals.totalCents, 6_006);
    assert.equal(totals.vatCents, 591);
    assert.deepEqual([totals.months[0], totals.months[1], totals.months[11]], [1_001, 2_002, 3_003]);
    assert.deepEqual(totals.natures.map((n) => [n.label, n.totalCents, n.count]), [['Repas', 3_003, 2], ['Téléphone', 3_003, 1]]);
    assert.equal((await api('GET', '/charges/totals?year=abc', { token: tokens.compta })).status, 400);

    const of = async (query) => { const r = await list(`from=2018-01-01&to=2018-12-31&${query}`); return [r.total, r.totalTtcCents]; };
    assert.deepEqual(await of(''), [3, 6_006]);
    assert.deepEqual(await of(`natureId=${nature('Repas')}`), [2, 3_003]);
    assert.deepEqual(await of('payment=DIRECT_DEBIT'), [1, 3_003]);
    assert.deepEqual(await of('q=TOTAUX'), [3, 6_006]);
    assert.deepEqual(await of('q=totaux-sarl'), [3, 6_006], 'recherche sans tenir compte de la ponctuation');
    assert.deepEqual(await of('q=%25'), [0, 0], 'le signe % n’est pas un joker');
    assert.equal((await api('GET', '/charges?from=2018-02-01&to=2018-01-01', { token: tokens.compta })).status, 400);
  });

  test('export CSV : mêmes filtres, virgule décimale, formules neutralisées, journalisé', async () => {
    await create({ spentOn: '2017-05-02', supplier: '=HYPERLINK("http://exemple.test")', amountTtcCents: 123_405, vatCents: 5, comment: 'a;b' });
    const csv = await api('GET', '/charges/export?from=2017-01-01&to=2017-12-31', { token: tokens.compta });
    assert.equal(csv.status, 200);
    const lines = csv.body.replace(/^\ufeff/, '').trim().split('\r\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^Date;Nature;Fournisseur;Montant TTC;TVA/);
    assert.match(lines[1], /^02\/05\/2017;Fournitures;"'=HYPERLINK\(""http:\/\/exemple\.test""\)";1234,05;0,05;Carte;Société;"a;b";non;non;oui/);
    const log = await prisma.auditLog.findFirst({ where: { entity: 'Charge', action: 'EXPORT' }, orderBy: { createdAt: 'desc' } });
    assert.equal(log.after.lignes, 1);
  });
});

describe('résultat de gestion : aucun double comptage', () => {
  test('comprise dans les frais de structure = sans effet ; sinon, comptée une seule fois, en HT', async () => {
    const day = '2019-06-12';
    const start = await profit(day);
    assert.equal(start.costs.chargesCents, 0);

    // 1. Nature déjà comprise (défaut) : tracée, mais le résultat ne bouge pas d'un centime
    const included = await create({ spentOn: day, natureId: nature('Téléphone'), supplier: 'Opérateur', amountTtcCents: 12_000, vatCents: 2_000 });
    let now = await profit(day);
    assert.deepEqual([now.costs, now.resultCents, now.byTruck], [start.costs, start.resultCents, start.byTruck]);
    assert.equal(now.includedChargesCents, 10_000, 'montant HT, pour information');

    // 2. Nature non comprise : HT ajouté une seule fois, au total comme dans les tableaux
    const extra = ok(await api('POST', '/charge-natures', { token: tokens.compta, body: { label: `Hors structure ${run}`, inStructure: false } }), 201);
    const added = await create({ spentOn: day, natureId: extra.id, supplier: 'Traiteur', amountTtcCents: 24_000, vatCents: 4_000 });
    now = await profit(day);
    assert.equal(now.costs.chargesCents, 20_000);
    assert.equal(now.costs.totalCents, start.costs.totalCents + 20_000);
    assert.equal(now.resultCents, start.resultCents - 20_000);
    assert.equal(now.byTruck.reduce((sum, t) => sum + t.costCents, 0), now.costs.totalCents, 'les tableaux retombent sur le total');
    assert.equal(now.includedChargesCents, 10_000);

    // 3. La même nature repasse « comprise » : la charge sort du résultat, sans être perdue
    ok(await api('PATCH', `/charge-natures/${extra.id}`, { token: tokens.compta, body: { inStructure: true } }));
    now = await profit(day);
    assert.deepEqual([now.costs.chargesCents, now.costs.totalCents, now.includedChargesCents], [0, start.costs.totalCents, 30_000]);
    ok(await api('PATCH', `/charge-natures/${extra.id}`, { token: tokens.compta, body: { inStructure: false } }));

    // 4. Sans TVA saisie : comptée pour son TTC, et l'écran le dit
    const noVat = await create({ spentOn: day, natureId: extra.id, supplier: 'Sans TVA', amountTtcCents: 5_000 });
    now = await profit(day);
    assert.equal(now.costs.chargesCents, 25_000);
    assert.ok(now.warnings.some((w) => /^1 charge de la société sans TVA/.test(w)));

    // 5. Annulée : elle ne compte plus
    for (const { id } of [added, noVat]) ok(await api('POST', `/charges/${id}/cancel`, { token: tokens.compta, body: { reason: 'Essai' } }));
    now = await profit(day);
    assert.deepEqual([now.costs, now.resultCents], [start.costs, start.resultCents]);
    ok(await api('POST', `/charges/${included.id}/cancel`, { token: tokens.compta, body: { reason: 'Essai' } }));
    assert.equal((await profit(day)).includedChargesCents, 0);
  });

  test('les notes de frais des conducteurs et les charges de la société restent deux postes séparés', async () => {
    const day = '2019-06-13';
    const marc = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    const note = await prisma.expense.create({ data: { driverId: marc.id, spentAt: new Date(`${day}T00:00:00Z`), category: 'PARKING', amountTtc: 24, vatAmount: 4, status: 'APPROVED' } });
    const extra = ok(await api('POST', '/charge-natures', { token: tokens.compta, body: { label: `Séparée ${run}`, inStructure: false } }), 201);
    await create({ spentOn: day, natureId: extra.id, supplier: 'Parking', amountTtcCents: 2_400, vatCents: 400 });
    const { costs } = await profit(day);
    assert.deepEqual([costs.expensesCents, costs.chargesCents, costs.totalCents], [2_000, 2_000, 4_000]);
    await prisma.expense.delete({ where: { id: note.id } });
    assert.equal((await list(`from=${day}&to=${day}`)).total, 1, 'une note de frais n’apparaît pas dans les charges');
  });
});
