// Résultat de gestion et vie d'un véhicule : un contrat terminé n'efface pas le coût des missions déjà faites,
// et un camion ne coûte « à l'arrêt » que pendant qu'il fait partie du parc.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sheetGap } from '../dist/modules/profitability/mission-costing.js';
import { addDays, today } from '../dist/common/dates.js';
import { api, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://convoi:convoi_dev_local@127.0.0.1:5432/convoi_test?schema=public';
const cwd = fileURLToPath(new URL('..', import.meta.url));
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const iso = (date) => date.toISOString().slice(0, 10);

describe('fiche coûts et date de fin de contrat', () => {
  const ended = new Date('2026-12-10T00:00:00Z');
  test('la fiche compte jusqu’au dernier jour inclus, puis plus', () => {
    assert.equal(sheetGap({ active: true, leaseEndedOn: null }, '2026-12-11', 'camion X'), null);
    assert.equal(sheetGap({ active: false, leaseEndedOn: ended }, '2026-12-10', 'camion X'), null);
    assert.equal(sheetGap({ active: false, leaseEndedOn: ended }, '2026-12-11', 'camion X'), 'contrat de location terminé le 10/12/2026 : camion X');
    assert.equal(sheetGap(null, '2026-12-10', 'camion X'), 'fiche coûts manquante : camion X');
    assert.equal(sheetGap({ active: false, leaseEndedOn: null }, '2026-12-10', 'camion X'), 'fiche coûts manquante : camion X');
  });
});

describe('résultat de gestion après la fin d’un contrat', () => {
  let compta, parc, truck, contract;
  const created = [];
  const year = () => api('GET', `/profitability?period=year&date=${iso(today())}`, { token: compta }).then((r) => ok(r));
  const aboutTruck = (r) => r.warnings.filter((w) => w.includes('T-5102'));

  before(async () => {
    await startApi();
    for (const script of ['seed:cost', 'seed:rentabilite']) execSync(`npm run ${script}`, { cwd, env: { ...process.env, DATABASE_URL }, stdio: 'pipe' });
    compta = (await login('compta@convoi.example')).accessToken;
    parc = (await login('parc@convoi.example')).accessToken;
    truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-5102' }, include: { costSheet: true } });
    contract = truck.costSheet;
    assert.notEqual(contract.holding, 'ACHAT', 'T-5102 doit être en location');
  });
  after(async () => {
    const { active, leaseOutcome, leaseEndedOn, leaseEndNote, toVerify } = contract;
    await prisma.vehicleCostSheet.update({ where: { id: contract.id }, data: { active, leaseOutcome, leaseEndedOn, leaseEndNote, toVerify } });
    await prisma.truck.deleteMany({ where: { id: { in: created } } });
    await stopApi();
  });

  test('restituer le camion aujourd’hui ne change rien au résultat des missions passées', async () => {
    const before = await year();
    assert.deepEqual(aboutTruck(before), []);
    ok(await api('POST', `/leases/vehicle/truck/${truck.id}/end`, { token: parc, body: { outcome: 'RETURNED', date: iso(today()) } }));
    const after = await year();
    assert.deepEqual(aboutTruck(after), []);
    assert.ok(before.costs.missionsCents > 0);
    assert.deepEqual(after.costs, before.costs);
    assert.equal(after.resultCents, before.resultCents);
    assert.deepEqual(after.byTruck, before.byTruck);
  });

  test('seules les missions faites après la fin du contrat sont signalées, avec la date', async () => {
    const missions = await prisma.mission.findMany({ where: { truckId: truck.id, status: 'DELIVERED', waybills: { some: { invoiceLines: { some: {} } } } }, orderBy: { deliveredAt: 'asc' } });
    assert.ok(missions.length >= 4);
    const end = new Date(`${iso(missions[1].deliveredAt)}T00:00:00Z`);
    await prisma.vehicleCostSheet.update({ where: { id: contract.id }, data: { leaseEndedOn: end } });
    const r = await year();
    const flagged = aboutTruck(r).filter((w) => w.startsWith('Mission'));
    assert.ok(flagged.length > 0);
    for (const w of flagged) assert.match(w, /contrat de location terminé le \d\d\/\d\d\/2\d{3} : camion T-5102/);
    for (const m of missions.slice(0, 2)) assert.ok(!flagged.some((w) => w.includes(m.reference)), `${m.reference} garde son coût`);
    for (const m of missions.slice(2)) assert.ok(flagged.some((w) => w.includes(m.reference)), `${m.reference} est signalée`);
    assert.ok(!aboutTruck(r).some((w) => w.includes("à l'arrêt")), 'un camion rendu n’est plus « à l’arrêt »');
  });

  test('un camion ajouté aujourd’hui n’a pas de jours d’arrêt avant son arrivée', async () => {
    const before = await year();
    const added = ok(await api('POST', '/trucks', { token: parc, body: { code: `N-${run}`, plate: `N${run}`.slice(0, 12), brand: 'Volvo', model: 'FH' } }), 201);
    created.push(added.id);
    const { id, truckId, trailerId, createdAt, updatedAt, ...copy } = contract;
    await prisma.vehicleCostSheet.create({ data: { ...copy, truckId: added.id, rentStartDate: null, active: true, leaseOutcome: null, leaseEndedOn: null } });
    const row = (await year()).byTruck.find((t) => t.truckId === added.id);
    assert.ok((row?.idleDays ?? 0) <= 1, `${row?.idleDays} jours d'arrêt pour un camion arrivé aujourd'hui`);
    // Arrivé il y a deux semaines : ces jours-là comptent
    await prisma.truck.update({ where: { id: added.id }, data: { createdAt: addDays(today(), -14) } });
    const later = (await year()).byTruck.find((t) => t.truckId === added.id);
    assert.ok(later.idleDays >= 6, `${later.idleDays} jours`);
    assert.ok(before.idle.workingDays >= later.idleDays);
  });

  test('un doublon dit quelle valeur est en cause', async () => {
    const plate = `D${run}`.slice(0, 12);
    const body = { code: `D-${run}`, plate, brand: 'Volvo', model: 'FH' };
    created.push(ok(await api('POST', '/trucks', { token: parc, body }), 201).id);
    const twice = await api('POST', '/trucks', { token: parc, body: { ...body, code: `D2-${run}` } });
    assert.equal(twice.status, 409);
    assert.match(twice.body.message, /immatriculation/i);
  });
});
