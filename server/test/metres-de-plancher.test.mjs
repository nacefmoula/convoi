// Mètres de plancher (MPL) : reprise dans les documents, taux de remplissage, groupage et partage exact du coût.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { fillRate, loadWeights, splitExactly } from '../dist/common/loading.js';
import { api, device, login, pdf, pdfText, prisma, run, runScript, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const state = {};
let tokens;

before(async () => {
  await startApi();
  runScript('seed:cost');
  tokens = {};
  for (const name of ['compta', 'admin', 'exploitation', 'rh', 'parc']) tokens[name] = (await login(`${name}@convoi.example`)).accessToken;
  tokens.marc = (await login('m.martin@convoi.example', { device: device() })).accessToken;
  state.truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } });
  state.trailer = await prisma.trailer.findUniqueOrThrow({ where: { code: 'R-1180' } });
  state.marc = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
  state.karim = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'k.diallo@convoi.example' } } });
  state.client = await prisma.client.create({ data: { name: `Client plancher ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' } });
});
after(stopApi);

let n = 0;
/** Mission livrée le 10 mars 2026 (loin des données de démonstration), avec sa lettre de voiture. */
async function delivered(data = {}) {
  const deliveredAt = new Date('2026-03-10T14:00:00Z');
  const pickupAt = new Date('2026-03-10T08:00:00Z');
  const mission = await prisma.mission.create({
    data: {
      reference: `P-${run}-${++n}`, clientId: state.client.id, driverId: state.marc.id, status: 'DELIVERED',
      pickupAddress: 'a', pickupCity: 'Lyon', pickupAt, deliveryAddress: 'b', deliveryCity: 'Dijon', deliveryAt: deliveredAt, deliveredAt, startedAt: pickupAt,
      plannedKm: 195, plannedDays: 1, plannedTollsCents: 3601, truckId: state.truck.id, trailerId: state.trailer.id, ...data,
    },
  });
  const waybill = await prisma.waybill.create({ data: { number: `W${run}${n}`, driverId: state.marc.id, missionId: mission.id, clientId: state.client.id, status: 'ASSIGNED' } });
  return { ...mission, waybill };
}
async function invoice(missions, issueDate = '2026-03-12') {
  const draft = ok(await api('POST', '/invoices', {
    token: tokens.compta,
    body: { clientId: state.client.id, lines: missions.map((m) => ({ designation: `Transport ${m.reference}`, quantity: 1, unitPriceHt: 400, vatRate: 20, waybillId: m.waybill.id })) },
  }), 201);
  ok(await api('POST', `/invoices/${draft.id}/issue`, { token: tokens.compta }));
  await prisma.invoice.update({ where: { id: draft.id }, data: { issueDate: new Date(`${issueDate}T00:00:00Z`) } });
  return draft.id;
}
const result = async (query = 'period=month&date=2026-03-12') => ok(await api('GET', `/profitability?${query}`, { token: tokens.compta }));
const rowOf = (r, mission) => r.byMission.find((m) => m.id === mission.id);
const group = (missions, token = tokens.exploitation) => api('POST', '/load-groups', { token, body: { missionIds: missions.map((m) => m.id) } });

describe('fonctions pures', () => {
  test('partage au prorata, vérifié à la main', () => {
    // 1 000,00 € pour 4,80 m, 3,20 m et 5,60 m (13,60 m) : 352,941…, 235,294…, 411,764… : le centime restant va au plus grand reste
    assert.deepEqual(splitExactly(100_000, [480, 320, 560]), [35_294, 23_529, 41_177]);
    assert.deepEqual(splitExactly(100, [1, 1, 1]), [34, 33, 33]);
    assert.deepEqual(splitExactly(0, [5, 5]), [0, 0]);
    assert.deepEqual(splitExactly(1, [1, 999]), [0, 1]);
    assert.throws(() => splitExactly(10, [0, 0]), RangeError);
    assert.throws(() => splitExactly(10.5, [1]), RangeError);
  });

  test('la somme des parts est exactement le total, sur 5 000 tirages', () => {
    let seed = 42;
    const random = (max) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % max;
    for (let i = 0; i < 5000; i++) {
      const total = random(5_000_000);
      const weights = Array.from({ length: 1 + random(9) }, () => 1 + random(1360));
      const parts = splitExactly(total, weights);
      assert.equal(parts.reduce((a, b) => a + b, 0), total);
      const sum = weights.reduce((a, b) => a + b, 0);
      parts.forEach((part, k) => assert.ok(Math.abs(part - (total * weights[k]) / sum) < 1, 'à moins d’un centime du prorata'));
    }
  });

  test('un seul mètre de plancher manquant : parts égales', () => {
    assert.deepEqual(loadWeights([4.8, 3.2]), { basis: 'MPL', weights: [480, 320] });
    assert.deepEqual(loadWeights([4.8, null, 2]), { basis: 'EQUAL', weights: [1, 1, 1] });
    assert.deepEqual([fillRate(1088, 1360), fillRate(1360, 1360).over, fillRate(1361, 1360).over], [{ percent: 80, over: false }, false, true]);
  });
});

describe('coût', () => {
  test('une mission NON groupée garde exactement son calcul : avec ou sans mètres de plancher', async () => {
    const alone = await delivered();
    await invoice([alone]);
    const before = rowOf(await result(), alone);
    assert.equal(before.costStatus, 'OK');
    assert.equal(before.group, null);
    // Le montant est celui du calcul de trajet existant (aller + retour à vide)
    const settings = await prisma.costYearSettings.findUniqueOrThrow({ where: { year: 2026 } });
    const on = new Date('2026-03-10T00:00:00Z');
    const fuel = (await prisma.fuelPrice.findFirst({ where: { zone: settings.fuelZone, day: { lte: on } }, orderBy: [{ day: 'desc' }, { createdAt: 'desc' }] }))
      ?? (await prisma.fuelPrice.findFirstOrThrow({ where: { zone: settings.fuelZone, day: { gt: on } }, orderBy: { day: 'asc' } }));
    const trip = ok(await api('POST', '/cost/trip/compute', {
      token: tokens.compta,
      body: { year: 2026, origin: 'A', destination: 'B', truckId: state.truck.id, trailerId: state.trailer.id, driverId: state.marc.id, returnMode: 'VIDE',
        outKm: 195, returnKm: 195, outDays: 1, returnDays: 0, tollsCents: 3601, returnTollsCents: 0, fuelPriceTtcMc: fuel.priceTtcMc },
    }));
    assert.equal(before.costCents, trip.trip.total.totalCents);
    // Renseigner les mètres de plancher ne change rien au coût d'une mission seule : à part eux, la ligne entière est identique
    await prisma.mission.update({ where: { id: alone.id }, data: { loadingMeters: 4.8 } });
    const after = { ...before, transport: { ...before.transport, loadingMeters: 4.8 } };
    assert.deepEqual(rowOf(await result(), alone), after);
    state.alone = { mission: alone, before: after };
  });

  test('groupage : le trajet est compté une fois, réparti au prorata des mètres, au centime ; dégrouper rend le calcul d’origine', async () => {
    const missions = [await delivered({ loadingMeters: 4.8 }), await delivered({ loadingMeters: 3.2 }), await delivered({ loadingMeters: 5.6 })];
    await invoice(missions);
    const solo = (await result()).byMission.filter((m) => missions.some((x) => x.id === m.id)).map((m) => m.costCents);
    const trip = solo[0];
    assert.deepEqual(solo, [trip, trip, trip], 'non groupées : trois trajets complets');

    const created = ok(await group(missions), 201);
    assert.match(created.reference, /^G-\d{4}-\d{4}$/);
    const r = await result();
    const rows = missions.map((m) => rowOf(r, m));
    assert.deepEqual(rows.map((m) => m.costCents), splitExactly(trip, [480, 320, 560]));
    assert.equal(rows.reduce((s, m) => s + m.costCents, 0), trip, 'la somme des parts est exactement le coût du trajet');
    assert.deepEqual(rows.map((m) => m.group.sharePercent), [35.29, 23.53, 41.18]);
    assert.ok(rows.every((m) => m.group.totalCostCents === trip && m.group.basis === 'MPL' && m.group.reference === created.reference));
    // Les tableaux retombent toujours sur les totaux, et la mission seule n'a pas bougé
    assert.equal(r.byMission.reduce((s, m) => s + m.costCents, 0), r.costs.missionsCents);
    assert.equal(r.byTruck.reduce((s, t) => s + t.costCents, 0), r.costs.totalCents);
    assert.deepEqual(rowOf(r, state.alone.mission), state.alone.before);

    // Un mètre de plancher manquant : parts égales, et l'écran le dit
    await prisma.mission.update({ where: { id: missions[1].id }, data: { loadingMeters: null } });
    const equal = await result();
    assert.deepEqual(missions.map((m) => rowOf(equal, m).costCents), splitExactly(trip, [1, 1, 1]));
    assert.ok(equal.warnings.some((w) => w.includes(created.reference) && /parts égales/.test(w)));
    assert.match(rowOf(equal, missions[0]).costNote, /mètres de plancher manquants/);

    // Des km réels plus longs sur une seule mission : le trajet commun prend la plus grande valeur, une seule fois
    await prisma.mission.update({ where: { id: missions[1].id }, data: { loadingMeters: 3.2, actualKm: 205 } });
    const longer = await result();
    const total = rowOf(longer, missions[0]).group.totalCostCents;
    assert.ok(total > trip);
    assert.equal(missions.reduce((s, m) => s + rowOf(longer, m).costCents, 0), total);
    await prisma.mission.update({ where: { id: missions[1].id }, data: { actualKm: null } });

    assert.equal((await api('DELETE', `/load-groups/${created.id}`, { token: tokens.exploitation })).status, 204);
    assert.deepEqual((await result()).byMission.filter((m) => missions.some((x) => x.id === m.id)).map((m) => m.costCents), solo);
    const log = await prisma.auditLog.findMany({ where: { entity: 'LoadGroup', entityId: created.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(log.map((l) => l.action), ['CREATE', 'DELETE']);
  });

  test('factures à des dates différentes : chaque part compte dans sa période, le total reste celui du trajet', async () => {
    const missions = [await delivered({ loadingMeters: 6 }), await delivered({ loadingMeters: 7.6 })];
    await invoice([missions[0]], '2026-04-08');
    await invoice([missions[1]], '2026-05-08');
    ok(await group(missions), 201);
    const april = rowOf(await result('period=month&date=2026-04-08'), missions[0]);
    const may = rowOf(await result('period=month&date=2026-05-08'), missions[1]);
    assert.equal(april.costCents + may.costCents, april.group.totalCostCents);
    // Livrée et pas encore facturée : seulement sa part aussi
    const pending = [await delivered({ loadingMeters: 2 }), await delivered({ loadingMeters: 2 })];
    ok(await group(pending), 201);
    const shares = (await result('period=month&date=2026-03-12')).notInvoiced.missions.filter((m) => pending.some((p) => p.id === m.id));
    assert.equal(shares.reduce((s, m) => s + m.costCents, 0), shares[0].group.totalCostCents);
  });
});

describe('groupage : règles et droits', () => {
  test('réservé à l’exploitation ; même conducteur, même période, un seul chargement', async () => {
    const [a, b] = [await delivered(), await delivered()];
    for (const name of ['compta', 'rh', 'parc', 'marc']) assert.equal((await group([a, b], tokens[name])).status, 403, name);
    assert.equal((await group([a])).status, 400);
    const other = await delivered({ driverId: state.karim.id });
    assert.equal((await group([a, other])).status, 400);
    const truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-3310' } });
    assert.equal((await group([a, await delivered({ truckId: truck.id })])).status, 400);
    const late = new Date('2026-03-20T08:00:00Z');
    assert.equal((await group([a, await delivered({ pickupAt: late, deliveryAt: late, deliveredAt: late })])).status, 400);
    const created = ok(await group([a, b]), 201);
    const c = await delivered();
    assert.equal((await group([a, c])).status, 409, 'déjà dans un chargement');
    const changed = ok(await api('PUT', `/load-groups/${created.id}`, { token: tokens.exploitation, body: { missionIds: [a.id, b.id, c.id] } }));
    assert.equal(changed.load.group.missions.length, 3);
  });

  test('une mission groupée ne change pas seule de camion ni de dates ; le reste se corrige toujours', async () => {
    const [a, b, alone] = [await delivered(), await delivered(), await delivered()];
    const created = ok(await group([a, b]), 201);
    const truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-3310' } });
    const transport = (mission, body) => api('PATCH', `/missions/${mission.id}/transport`, { token: tokens.exploitation, body });
    const refused = await transport(b, { truckId: truck.id });
    assert.equal(refused.status, 409);
    assert.match(refused.body.message, new RegExp(`${b.reference} fait partie du chargement ${created.reference}`));
    assert.equal((await prisma.mission.findUniqueOrThrow({ where: { id: b.id } })).truckId, state.truck.id);
    ok(await transport(b, { actualKm: 210 }));
    ok(await transport(b, { truckId: state.truck.id, actualKm: null }));
    ok(await transport(alone, { truckId: truck.id }));

    const at = (day) => ({ pickupAt: `2026-12-${day}T08:00:00+01:00`, deliveryAt: `2026-12-${day}T17:00:00+01:00` });
    const create = async () => ok(await api('POST', '/missions', {
      token: tokens.exploitation,
      body: { clientId: state.client.id, driverId: state.marc.id, pickupAddress: 'a', pickupCity: 'Lyon', deliveryAddress: 'b', deliveryCity: 'Dijon', ...at(29) },
    }), 201);
    const [c, e] = [await create(), await create()];
    const pair = ok(await group([c, e]), 201);
    const patch = (body) => api('PATCH', `/missions/${c.id}`, { token: tokens.exploitation, body });
    assert.equal((await patch(at(31))).status, 409, 'elle ne part plus le même jour');
    ok(await patch({ pickupAt: '2026-12-29T10:00:00+01:00' }));
    ok(await patch({ instructions: 'Quai 4' }));
    ok(await api('DELETE', `/load-groups/${pair.id}`, { token: tokens.exploitation }), 204);
    ok(await patch(at(31)));

    // Livrées avec deux camions (relais après une panne) : le conducteur n'est pas bloqué, le bureau est averti
    await prisma.mission.update({ where: { id: b.id }, data: { truckId: truck.id } });
    const seen = ok(await api('GET', `/missions/${a.id}`, { token: tokens.exploitation }));
    assert.ok(seen.load.warnings.some((w) => /camions différents/.test(w)));
    await prisma.mission.deleteMany({ where: { id: { in: [c.id, e.id] } } });
  });

  test('changer le conducteur d’une mission groupée change tout le chargement ; annuler la défait', async () => {
    const at = { pickupAt: '2026-12-29T08:00:00+01:00', deliveryAt: '2026-12-29T17:00:00+01:00' };
    const create = async (loadingMeters) => ok(await api('POST', '/missions', {
      token: tokens.exploitation,
      body: { clientId: state.client.id, driverId: state.marc.id, pickupAddress: 'a', pickupCity: 'Lyon', deliveryAddress: 'b', deliveryCity: 'Dijon', ...at, loadingMeters },
    }), 201);
    const [a, b] = [await create(8), await create(7)];
    ok(await group([a, b]), 201);
    ok(await api('POST', `/missions/${a.id}/assign`, { token: tokens.exploitation, body: { driverId: state.karim.id } }));
    assert.equal((await prisma.mission.findUniqueOrThrow({ where: { id: b.id } })).driverId, state.karim.id);
    // 15 m pour 13,60 m : avertissement, mais rien n'est refusé
    const seen = ok(await api('GET', `/missions/${b.id}`, { token: tokens.exploitation }));
    assert.deepEqual([seen.load.totalMeters, seen.load.capacityMeters, seen.load.fillPercent, seen.load.over], [15, 13.6, 110, true]);
    assert.match(seen.load.warnings[0], /Capacité dépassée : 15,00 m de plancher pour 13,60 m utiles/);
    ok(await api('PATCH', `/missions/${a.id}`, { token: tokens.exploitation, body: { status: 'CANCELLED' } }));
    const left = ok(await api('GET', `/missions/${b.id}`, { token: tokens.exploitation }));
    assert.equal(left.loadGroupId, null, 'une seule mission restante : plus de chargement groupé');
    assert.equal(left.load.group, null);
    await prisma.mission.deleteMany({ where: { id: { in: [a.id, b.id] } } });
  });
});

describe('mètres de plancher dans les écrans et les documents', () => {
  test('remorque : 13,60 m par défaut, modifiable, et le taux suit', async () => {
    const plate = `PL-${String(run).slice(-6)}`;
    const trailer = ok(await api('POST', '/trailers', { token: tokens.parc, body: { code: plate, plate, kind: 'Tautliner' } }), 201);
    assert.equal(Number(trailer.usefulLengthM), 13.6);
    assert.equal((await api('PATCH', `/trailers/${trailer.id}`, { token: tokens.parc, body: { usefulLengthM: 0 } })).status, 400);
    assert.equal((await api('PATCH', `/trailers/${trailer.id}`, { token: tokens.parc, body: { usefulLengthM: null } })).status, 400);
    assert.equal(Number(ok(await api('PATCH', `/trailers/${trailer.id}`, { token: tokens.parc, body: { usefulLengthM: 7.2 } })).usefulLengthM), 7.2);
    const mission = await delivered({ trailerId: trailer.id, loadingMeters: 3.6 });
    const { load } = ok(await api('GET', `/missions/${mission.id}`, { token: tokens.exploitation }));
    assert.deepEqual([load.fillPercent, load.over, load.trailerCode, load.assumedCapacity], [50, false, plate, false]);
  });

  test('repris de la mission dans la lettre de voiture, la facture, l’avoir et leurs PDF', async () => {
    const mission = await delivered({ loadingMeters: 4.8 });
    assert.equal(Number(ok(await api('GET', `/waybills/${mission.waybill.id}`, { token: tokens.exploitation })).loadingMeters), 4.8);
    // Corrigé sur la lettre : c'est cette valeur qui part sur la facture
    ok(await api('POST', `/waybills/${mission.waybill.id}/assign`, { token: tokens.exploitation, body: { clientId: state.client.id, loadingMeters: 5.25 } }));
    const draft = ok(await api('POST', '/invoices/from-waybills', { token: tokens.compta, body: { waybillIds: [mission.waybill.id] } }), 201);
    assert.equal(Number(draft.lines[0].loadingMeters), 5.25);
    ok(await api('PATCH', `/invoices/${draft.id}`, { token: tokens.compta, body: { lines: [{ designation: 'Transport Lyon - Dijon', quantity: 1, unitPriceHt: 500, vatRate: 20, waybillId: mission.waybill.id, loadingMeters: 5.25 }] } }));
    ok(await api('POST', `/invoices/${draft.id}/issue`, { token: tokens.compta }));
    assert.match(pdfText(await pdf(`/invoices/${draft.id}/pdf`, tokens.compta)), /Mètres de plancher : 5,25 m/);
    const credit = ok(await api('POST', `/invoices/${draft.id}/credit-notes`, { token: tokens.compta, body: { reason: 'Test' } }), 201);
    assert.equal(Number(credit.lines[0].loadingMeters), 5.25);
  });

  test('devis : repris d’une mission du client, imprimé, puis gardé à la conversion ; rien n’est imprimé sans valeur', async () => {
    const mission = await delivered({ loadingMeters: 6.4 });
    const list = ok(await api('GET', `/quotes/missions?clientId=${state.client.id}`, { token: tokens.compta }));
    assert.equal(Number(list.find((m) => m.id === mission.id).loadingMeters), 6.4);
    assert.equal((await api('GET', `/quotes/missions?clientId=${state.client.id}`, { token: tokens.exploitation })).status, 403);
    const line = { designation: 'Transport Lyon - Dijon', quantity: 1, unitPriceHt: 500, vatRate: 20 };
    const quote = ok(await api('POST', '/quotes', { token: tokens.compta, body: { clientId: state.client.id, lines: [{ ...line, loadingMeters: 6.4 }] } }), 201);
    assert.match(pdfText(await pdf(`/quotes/${quote.id}/pdf`, tokens.compta)), /Mètres de plancher : 6,4 m/);
    for (const status of ['SENT', 'ACCEPTED']) ok(await api('POST', `/quotes/${quote.id}/status`, { token: tokens.compta, body: { status } }));
    const converted = ok(await api('POST', `/quotes/${quote.id}/convert`, { token: tokens.compta }), 201);
    assert.equal(Number(converted.lines[0].loadingMeters), 6.4);
    const plain = ok(await api('POST', '/quotes', { token: tokens.compta, body: { clientId: state.client.id, lines: [line] } }), 201);
    assert.doesNotMatch(pdfText(await pdf(`/quotes/${plain.id}/pdf`, tokens.compta)), /Mètres de plancher/);
  });

  test('le conducteur ne reçoit ni le groupe ni son partage', async () => {
    const missions = ok(await api('GET', '/me/missions', { token: tokens.marc }));
    assert.ok(missions.length && missions.every((m) => !('loadGroupId' in m) && !('load' in m)));
  });
});
