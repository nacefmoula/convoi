// Résultat de gestion au plus juste : camion retiré, journée de conducteur et journée de camion comptées à part, chargement groupé
// décalé, frais déjà compris dans l'estimation, mètres de plancher corrigés après la livraison.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { splitExactly } from '../dist/common/loading.js';
import { today } from '../dist/common/dates.js';
import { api, device, login, prisma, run, runScript, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const tokens = {};
const s = {};
let n = 0;

before(async () => {
  await startApi();
  runScript('seed:cost');
  for (const name of ['compta', 'admin', 'exploitation', 'rh', 'parc']) tokens[name] = (await login(`${name}@convoi.example`)).accessToken;
  const person = (email) => prisma.driver.findFirstOrThrow({ where: { user: { email } }, include: { user: true, costSheet: true } });
  [s.marc, s.karim] = [await person('m.martin@convoi.example'), await person('k.diallo@convoi.example')];
  // Karim n'a pas toujours de fiche coûts (données de démonstration du résultat de gestion) : celle de Marc fait l'affaire
  if (!s.karim.costSheet) {
    const { id: _id, driverId: _driver, ...sheet } = s.marc.costSheet;
    s.sheet = await prisma.driverCostSheet.create({ data: { ...sheet, driverId: s.karim.id } });
  }
  s.truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } });
  s.other = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-5102' } });
  s.client = await prisma.client.create({ data: { name: `Client juste ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' } });
});
after(async () => {
  if (s.sheet) await prisma.driverCostSheet.delete({ where: { id: s.sheet.id } });
  await stopApi();
});

/** Mission livrée en avril 2026, loin des données de démonstration ; `from` et `to` au format « JJTHH:MM » (UTC). */
async function delivered(from, to, data = {}) {
  const [startedAt, deliveredAt] = [from, to].map((at) => new Date(`2026-04-${at}:00Z`));
  const mission = await prisma.mission.create({
    data: {
      reference: `J${++n}-${run}`, clientId: s.client.id, driverId: s.marc.id, truckId: s.truck.id, status: 'DELIVERED', startedAt, deliveredAt, pickupAt: startedAt, deliveryAt: deliveredAt,
      pickupAddress: 'a', pickupCity: 'Lyon', deliveryAddress: 'b', deliveryCity: 'Dijon', plannedKm: 200, plannedDays: 1, ...data,
    },
  });
  const waybill = await prisma.waybill.create({ data: { number: `J${n}${run}`, driverId: mission.driverId, missionId: mission.id, clientId: s.client.id, status: 'ASSIGNED' } });
  const invoice = ok(await api('POST', '/invoices', { token: tokens.compta, body: { clientId: s.client.id, lines: [{ designation: 'Transport', quantity: 1, unitPriceHt: 900, vatRate: 20, waybillId: waybill.id }] } }), 201);
  ok(await api('POST', `/invoices/${invoice.id}/issue`, { token: tokens.compta }));
  await prisma.invoice.update({ where: { id: invoice.id }, data: { issueDate: new Date('2026-04-28T00:00:00Z') } });
  return mission;
}
const result = async (query = 'period=month&date=2026-04-28') => ok(await api('GET', `/profitability?${query}`, { token: tokens.compta }));
const rowOf = (r, mission) => r.byMission.find((m) => m.id === mission.id);
const transport = (mission, body, token = tokens.exploitation) => api('PATCH', `/missions/${mission.id}/transport`, { token, body });

describe('journée de conducteur et journée de camion', () => {
  test('un conducteur qui change de camion dans la journée : signalé, puis corrigé sans perdre la journée du second camion', async () => {
    const a = await delivered('07T06:00', '07T10:00');
    const b = await delivered('07T12:00', '07T16:00', { truckId: s.other.id });
    const before = await result();
    const said = before.warnings.filter((w) => w.includes(a.reference));
    assert.equal(said.length, 1, JSON.stringify(before.warnings));
    assert.ok(said[0].startsWith(`Marc Martin, le 07/04/2026 : 1 jour de conducteur compté en trop, sur plusieurs camions (${a.reference} avec T-4521, ${b.reference} avec T-5102)`), said[0]);

    const full = rowOf(before, b).costCents;
    ok(await transport(b, { actualDriverDays: 0 }));
    const fixed = await result();
    assert.deepEqual(fixed.warnings.filter((w) => w.includes(a.reference)), []);
    const row = rowOf(fixed, b);
    assert.deepEqual([row.days, row.driverDays, row.transport.actualDriverDays], [1, 0, 0]);
    const driverDay = full - row.costCents;
    assert.ok(driverDay > 10_000, 'la journée du conducteur est retirée');
    // Et rien d'autre : retirer les deux journées retire plus (celle du camion en plus)
    ok(await transport(b, { actualDays: 0, actualDriverDays: null }));
    const none = rowOf(await result(), b).costCents;
    assert.ok(none < row.costCents);
    ok(await transport(b, { actualDays: 0, actualDriverDays: 1 }));
    assert.equal(rowOf(await result(), b).costCents, none + driverDay, 'camion déjà compté ailleurs : seule la journée du conducteur reste');
    // La somme des tableaux retombe toujours sur les totaux
    const r = await result();
    assert.equal(r.byMission.reduce((sum, m) => sum + m.costCents, 0), r.costs.missionsCents);
    assert.equal((await transport(b, { actualDriverDays: 61 })).status, 400);
    assert.equal((await transport(b, { actualDriverDays: 1 }, tokens.rh)).status, 403);
  });

  test('deux conducteurs qui se relaient sur un camion : le conseil garde la journée du second', async () => {
    const a = await delivered('09T05:00', '09T11:00');
    const b = await delivered('09T13:00', '09T18:00', { driverId: s.karim.id });
    const [text, ...more] = (await result()).warnings.filter((w) => w.includes(b.reference));
    assert.equal(more.length, 0);
    assert.ok(text.startsWith(`T-4521, le 09/04/2026 : 1 jour de camion compté en trop (${a.reference}, ${b.reference})`), text);
    assert.match(text, /Plusieurs conducteurs se sont relayés/);
    ok(await transport(b, { actualDays: 0, actualDriverDays: 1 }));
    assert.deepEqual((await result()).warnings.filter((w) => w.includes(b.reference)), []);
  });

  test('le conducteur ne reçoit pas ces jours', async () => {
    const token = (await login('k.diallo@convoi.example', { device: device() })).accessToken;
    const mine = ok(await api('GET', '/me/missions', { token }));
    assert.ok(mine.every((m) => !('actualDriverDays' in m) && !('actualDays' in m)));
  });
});

test('chargement groupé décalé : le trajet compte du premier départ au dernier jour', async () => {
  const a = await delivered('13T06:00', '15T15:00', { plannedDays: 3, loadingMeters: 6 });
  const b = await delivered('14T06:00', '16T15:00', { plannedDays: 3, loadingMeters: 6 });
  const alone = await delivered('20T06:00', '23T15:00', { plannedDays: 4 }); // même trajet, quatre jours, en une seule mission
  ok(await api('POST', '/load-groups', { token: tokens.exploitation, body: { missionIds: [a.id, b.id] } }), 201);
  const r = await result();
  assert.deepEqual([rowOf(r, a).days, rowOf(r, b).days], [4, 4]);
  const share = rowOf(r, a).costCents + rowOf(r, b).costCents;
  assert.equal(share, rowOf(r, a).group.totalCostCents);
  // Seul le prix du gazole du jour peut les distinguer : moins de 2 % d'écart, alors qu'une journée en vaut plus de 20 %
  assert.ok(Math.abs(share - rowOf(r, alone).costCents) < 0.02 * share, `${share} et ${rowOf(r, alone).costCents}`);
  assert.deepEqual(r.warnings.filter((w) => w.includes(a.reference) || w.includes(rowOf(r, a).group.reference)), []);

  // Mètres de plancher corrigés après la livraison : le partage suit
  ok(await transport(b, { loadingMeters: 3 }));
  const corrected = await result();
  assert.deepEqual([a, b].map((m) => rowOf(corrected, m).costCents), splitExactly(share, [600, 300]));
  assert.equal(rowOf(corrected, b).transport.loadingMeters, 3);
  assert.equal((await transport(b, { loadingMeters: 0 })).status, 400);
  const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: 'Mission', entityId: b.id }, orderBy: { createdAt: 'desc' } });
  assert.deepEqual([log.before.loadingMeters, log.after.loadingMeters], ['6', '3']);
});

test('camion retiré : ses jours passés et la part de structure des autres camions ne bougent pas', async () => {
  const mission = await delivered('24T06:00', '24T15:00');
  const { costSheet: { id: _sheet, truckId: _truck, ...costSheet }, id: _id, ...model } = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-5102' }, include: { costSheet: true } });
  const truck = await prisma.truck.create({
    data: { ...model, code: `TR-${run}`, plate: `R-${run}`, vin: null, status: 'AVAILABLE', createdAt: new Date('2026-02-02T08:00:00Z'), costSheet: { create: { ...costSheet, rentStartDate: null } } },
  });
  try {
    const picture = async () => {
      const r = await result();
      const row = r.byTruck.find((t) => t.truckId === truck.id);
      return { idleDays: row?.idleDays, idleCents: row?.idleCents, mission: rowOf(r, mission).costCents, idle: r.idle, total: r.costs.totalCents };
    };
    const before = await picture();
    assert.ok(before.idleDays > 15 && before.idleCents > 0, JSON.stringify(before));
    const retired = ok(await api('PATCH', `/trucks/${truck.id}`, { token: tokens.parc, body: { status: 'RETIRED' } }));
    assert.equal(retired.retiredOn.slice(0, 10), today().toISOString().slice(0, 10));
    assert.deepEqual(await picture(), before);
    // Retiré à la mi-avril : plus aucun jour d'arrêt ensuite, et la structure se partage entre moins de camions
    await prisma.truck.update({ where: { id: truck.id }, data: { retiredOn: new Date('2026-04-16T00:00:00Z') } });
    const middle = await picture();
    assert.ok(middle.idleDays > 0 && middle.idleDays < before.idleDays);
    assert.ok(middle.mission > before.mission, 'mission du 24 : un camion de moins pour partager les frais de structure');
    // Remis en service : la date de retrait s'efface
    const back = ok(await api('PATCH', `/trucks/${truck.id}`, { token: tokens.parc, body: { status: 'AVAILABLE' } }));
    assert.equal(back.retiredOn, null);
    assert.deepEqual(await picture(), before);
  } finally {
    await prisma.vehicleCostSheet.deleteMany({ where: { truckId: truck.id } });
    await prisma.truck.delete({ where: { id: truck.id } });
  }
});

test('catégorie de frais ajoutée : « déjà comprise dans l’estimation » ne s’ajoute pas aux coûts', async () => {
  const create = (body) => api('POST', '/expense-categories', { token: tokens.admin, body });
  const abroad = ok(await create({ label: `Gazole étranger ${run}`, includedInEstimate: true }), 201);
  const washing = ok(await create({ label: `Lavage ${run}` }), 201);
  assert.deepEqual([abroad.includedInEstimate, washing.includedInEstimate], [true, false]);
  const base = { driverId: s.marc.id, spentAt: new Date('2020-04-14T00:00:00Z'), status: 'APPROVED', category: 'AUTRE' };
  const notes = [
    await prisma.expense.create({ data: { ...base, customCategoryId: abroad.id, amountTtc: 240, vatAmount: 40 } }),
    await prisma.expense.create({ data: { ...base, customCategoryId: washing.id, amountTtc: 60, vatAmount: 10 } }),
  ];
  try {
    const read = async () => {
      const r = await result('period=day&date=2020-04-14');
      return [r.costs.expensesCents, r.includedExpensesCents];
    };
    assert.deepEqual(await read(), [5_000, 20_000]);
    ok(await api('PATCH', `/expense-categories/${abroad.id}`, { token: tokens.admin, body: { includedInEstimate: false } }));
    assert.deepEqual(await read(), [25_000, 0]);
    const list = ok(await api('GET', '/expense-categories', { token: tokens.admin }));
    assert.deepEqual(list.filter((c) => c.system && c.includedInEstimate).map((c) => c.code).sort(), ['CARBURANT', 'HEBERGEMENT', 'PEAGE', 'REPAS']);
    const fuel = list.find((c) => c.code === 'CARBURANT');
    assert.equal((await api('PATCH', `/expense-categories/${fuel.id}`, { token: tokens.admin, body: { includedInEstimate: false } })).status, 409);
    ok(await api('PATCH', `/expense-categories/${fuel.id}`, { token: tokens.admin, body: { label: fuel.label, includedInEstimate: true } }));
  } finally {
    await prisma.expense.deleteMany({ where: { id: { in: notes.map((e) => e.id) } } });
  }
});
