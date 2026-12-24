// LLD / LOA : contrat porté par la fiche coûts, droits, avancement, récapitulatif, alertes de fin de contrat (J-90, J-30).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, daysBetween, today } from '../dist/common/dates.js';
import { addMonths, leaseEnd, wholeMonths } from '../dist/common/lease.js';
import { api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const iso = (date) => date.toISOString().slice(0, 10);
const utc = (day) => new Date(`${day}T00:00:00Z`);

test('dates de contrat : début + durée - 1 jour, fin de mois, mois entiers', () => {
  assert.equal(iso(leaseEnd({ rentStartDate: utc('2026-01-01'), rentMonths: 12, rentEndDate: null })), '2026-12-31');
  assert.equal(iso(leaseEnd({ rentStartDate: utc('2024-07-01'), rentMonths: 60, rentEndDate: null })), '2029-06-30');
  assert.equal(iso(addMonths(utc('2026-01-31'), 1)), '2026-02-28', 'pas de 31 février');
  assert.equal(iso(addMonths(utc('2028-01-31'), 1)), '2028-02-29', 'année bissextile');
  assert.equal(iso(leaseEnd({ rentStartDate: null, rentMonths: 24, rentEndDate: utc('2028-03-31') })), '2028-03-31', 'sans début : la fin saisie');
  assert.equal(wholeMonths(utc('2026-01-15'), utc('2026-07-14')), 5);
  assert.equal(wholeMonths(utc('2026-01-15'), utc('2026-07-15')), 6);
  assert.equal(wholeMonths(utc('2026-08-01'), utc('2026-07-01')), 0, 'jamais négatif');
});

describe('contrats LLD / LOA', () => {
  let admin, parc, exploitation, rh, compta, driver, base;
  const suffix = String(run).slice(-7);
  const lease = {}; // véhicules du test
  const now = today();

  /** Contrat qui se termine dans `days` jours (négatif : terminé depuis). */
  const endingIn = (days, extra = {}) => ({
    holding: 'LLD',
    rentStartDate: iso(addMonths(addDays(now, days + 1), -12)),
    rentMonths: 12,
    monthlyRentCents: 200_000,
    ...extra,
  });
  const truck = async (name) => ok(await api('POST', '/trucks', { token: parc, body: { code: `L${name}-${suffix}`, plate: `L${name}-${suffix}`, brand: 'DAF', model: 'XF' } }), 201);
  const put = (kind, id, body, token = parc) => api('PUT', `/leases/vehicle/${kind}/${id}`, { token, body });
  const truckOf = (name) => truck(name);
  const summary = async () => ok(await api('GET', '/leases', { token: parc })).summary;
  const alertsOf = async (vehicleId, token = parc) => ok(await api('GET', `/alerts?truckId=${vehicleId}&type=LEASE_END`, { token })).items;

  before(async () => {
    await startApi();
    const token = async (name) => (await login(`${name}@convoi.example`)).accessToken;
    [admin, parc, exploitation, rh, compta] = [await token('admin'), await token('parc'), await token('exploitation'), await token('rh'), await token('compta')];
    driver = (await login('m.martin@convoi.example', { device: device(`lease-${run}`) })).accessToken;
    base = await summary();
    for (const name of ['A', 'B', 'C', 'P']) lease[name] = await truck(name);
    lease.T = ok(await api('POST', '/trailers', { token: parc, body: { code: `LT-${suffix}`, plate: `LT-${suffix}`, kind: 'Benne' } }), 201);
  });
  after(stopApi);

  test('lecture : parc, comptabilité et administrateur ; modification : parc et administrateur seulement', async () => {
    const path = `/leases/vehicle/truck/${lease.A.id}`;
    const reads = [['GET', '/leases'], ['GET', path]];
    const writes = [['PUT', path, endingIn(300)], ['POST', `${path}/end`, { outcome: 'RETURNED' }], ['DELETE', path]];
    for (const [method, url, body] of [...reads, ...writes]) {
      for (const [who, token] of [['exploitation', exploitation], ['rh', rh], ['conducteur', driver]]) {
        assert.equal((await api(method, url, { token, body })).status, 403, `${who} ${method} ${url}`);
      }
      assert.equal((await api(method, url, { body })).status, 401);
    }
    // La comptabilité lit (elle porte le loyer dans le prix de revient) mais ne modifie rien
    for (const [method, url] of reads) assert.equal((await api(method, url, { token: compta })).status, 200, `compta ${method} ${url}`);
    for (const [method, url, body] of writes) assert.equal((await api(method, url, { token: compta, body })).status, 403, `compta ${method} ${url}`);
    assert.equal((await api('GET', '/leases', { token: admin })).status, 200);
    assert.equal((await api('GET', path, { token: parc })).status, 200);
    assert.equal(ok(await api('GET', path, { token: parc })).lease, null, 'pas encore de contrat');
  });

  test('saisie : fin calculée, loyer partagé avec la fiche coûts (une seule saisie), à vérifier par la compta', async () => {
    const dto = endingIn(300, {
      holding: 'LOA', lessor: '  Rhône Location Finance ', contractNumber: 'LOA-1', contractKm: 120_000, contractStartKm: 5000, extraKmMc: 9000,
      contactName: 'Isabelle Garnier', contactPhone: '01 99 00 12 34', contactEmail: 'gestion@example.test', monthlyRentCents: 238_000,
    });
    const saved = ok(await put('truck', lease.A.id, dto)).lease;
    assert.equal(saved.holding, 'LOA');
    assert.equal(saved.lessor, 'Rhône Location Finance', 'texte nettoyé');
    assert.equal(iso(new Date(saved.endDate)), iso(addDays(now, 300)));
    assert.equal(saved.daysLeft, 300);
    assert.equal(saved.status, 'ACTIVE');
    assert.equal(saved.monthlyRentCents, 238_000);

    // La même colonne alimente le prix de revient : la comptabilité voit ce loyer sur la fiche coûts...
    const sheet = ok(await api('GET', `/cost/trucks/${lease.A.id}`, { token: compta })).sheet;
    assert.equal(sheet.holding, 'LOA');
    assert.equal(sheet.monthlyRentCents, 238_000);
    assert.equal(sheet.rentMonths, 12);
    assert.equal(sheet.toVerify, true, 'un loyer saisi par le parc est à vérifier par la comptabilité');
    // ... et si elle le change, l'écran LLD / LOA suit
    ok(await api('PUT', `/cost/trucks/${lease.A.id}`, { token: compta, body: { monthlyRentCents: 245_000, toVerify: false } }));
    const after = ok(await api('GET', `/leases/vehicle/truck/${lease.A.id}`, { token: parc })).lease;
    assert.equal(after.monthlyRentCents, 245_000);
    // Modifier le contrat sans toucher au loyer ne remet pas la fiche « à vérifier »
    ok(await put('truck', lease.A.id, { ...dto, monthlyRentCents: 245_000, lessor: 'Rhône Location Finance' }));
    assert.equal(ok(await api('GET', `/cost/trucks/${lease.A.id}`, { token: compta })).sheet.toVerify, false);
    // Aucune autre donnée de la fiche coûts (assurance, conso...) ne sort par l'écran du parc
    const text = JSON.stringify(ok(await api('GET', '/leases', { token: parc })));
    for (const key of ['insuranceAnnualCents', 'consumptionDeciL', 'tyreSetCents', 'maintenancePerKmMc']) assert.ok(!text.includes(key), key);
  });

  test('validation des entrées', async () => {
    const good = endingIn(300);
    const bad = async (change) => (await put('truck', lease.B.id, { ...good, ...change })).status;
    assert.equal(await bad({ holding: 'ACHAT' }), 400);
    assert.equal(await bad({ rentMonths: 0 }), 400);
    assert.equal(await bad({ rentMonths: 241 }), 400);
    assert.equal(await bad({ rentStartDate: '2026-13-40' }), 400);
    assert.equal(await bad({ rentStartDate: undefined }), 400);
    assert.equal(await bad({ monthlyRentCents: -1 }), 400);
    assert.equal(await bad({ monthlyRentCents: 12.5 }), 400);
    assert.equal(await bad({ contractKm: 0 }), 400);
    assert.equal(await bad({ extraKmMc: 999_999_999 }), 400);
    assert.equal(await bad({ contactEmail: 'pas-un-courriel' }), 400);
    assert.equal(await bad({ lessor: 'x'.repeat(121) }), 400);
    assert.equal((await api('PUT', `/leases/vehicle/camion/${lease.B.id}`, { token: parc, body: good })).status, 400, 'type de véhicule inconnu');
    assert.equal((await api('PUT', '/leases/vehicle/truck/pas-un-uuid', { token: parc, body: good })).status, 400);
    assert.equal((await put('truck', '00000000-0000-4000-8000-00000000dead', good)).status, 404);
    assert.equal((await put('trailer', lease.B.id, good)).status, 404, 'un camion n\'est pas une remorque');
    assert.equal(ok(await api('GET', `/leases/vehicle/truck/${lease.B.id}`, { token: parc })).lease, null, 'rien n\'a été enregistré');
  });

  test('avancement : mois écoulés, kilomètres parcourus, projection à l\'échéance', async () => {
    const start = addMonths(now, -6);
    const dto = { holding: 'LLD', rentStartDate: iso(start), rentMonths: 12, monthlyRentCents: 100_000, contractKm: 100_000, contractStartKm: 10_000, extraKmMc: 10_000 };
    await prisma.truck.update({ where: { id: lease.P.id }, data: { mileageKm: 60_000 } });
    const view = ok(await put('truck', lease.P.id, dto)).lease;
    assert.equal(view.durationMonths, 12);
    assert.equal(view.monthsElapsed, 6);
    assert.equal(view.currentKm, 60_000);
    assert.equal(view.drivenKm, 50_000);
    const end = leaseEnd({ rentStartDate: start, rentMonths: 12, rentEndDate: null });
    const expected = Math.round((50_000 / daysBetween(start, now)) * (daysBetween(start, end) + 1));
    assert.equal(view.projectedKm, expected);
    assert.ok(view.projectedKm > 95_000 && view.projectedKm < 105_000, `projection plausible : ${view.projectedKm}`);
    // 1 € de 10 000 Mc le km = 10 centimes
    assert.equal(view.projectedOverrunCents, Math.round((Math.max(0, expected - 100_000) * 10_000) / 1000));

    // Sans coût du km supplémentaire : pas de montant de dépassement
    const noExtra = ok(await put('truck', lease.P.id, { ...dto, extraKmMc: null })).lease;
    assert.equal(noExtra.projectedOverrunCents, null);
    // Sans compteur de départ : on ne devine pas les kilomètres parcourus
    const noStart = ok(await put('truck', lease.P.id, { ...dto, contractStartKm: null })).lease;
    assert.equal(noStart.drivenKm, null);
    assert.equal(noStart.projectedKm, null);
    // Contrat très récent : pas assez de recul pour projeter
    const recent = ok(await put('truck', lease.P.id, { ...dto, rentStartDate: iso(addDays(now, -20)) })).lease;
    assert.equal(recent.monthsElapsed, 0);
    assert.equal(recent.projectedKm, null);
    // Contrat pas encore commencé : 0 mois
    assert.equal(ok(await put('truck', lease.P.id, { ...dto, rentStartDate: iso(addDays(now, 30)) })).lease.monthsElapsed, 0);
    // Une remorque n'a pas de compteur
    const trailer = ok(await put('trailer', lease.T.id, endingIn(200, { contractKm: 50_000, contractStartKm: 0 }))).lease;
    assert.equal(trailer.kind, 'trailer');
    assert.equal(trailer.currentKm, null);
    assert.equal(trailer.drivenKm, null);
  });

  test('liste et récapitulatif : contrats en cours, loyers, prochaine échéance, filtres', async () => {
    // A : 300 jours (déjà saisi). B : bientôt ; C : terminé ; T : remorque à 200 jours ; P : repassé à 300 jours
    ok(await put('truck', lease.P.id, endingIn(500, { monthlyRentCents: 100_000 })));
    ok(await put('truck', lease.B.id, endingIn(80, { monthlyRentCents: 300_000 })));
    ok(await put('truck', lease.C.id, endingIn(-10, { monthlyRentCents: 999_900 })));
    const list = async (view) => ok(await api('GET', `/leases${view ? `?view=${view}` : ''}`, { token: parc }));
    const mine = (items) => items.filter((l) => [lease.A, lease.B, lease.C, lease.P, lease.T].some((v) => v.id === l.vehicleId));
    const all = await list('all');

    assert.deepEqual(mine(all.items).map((l) => l.code), [lease.C, lease.B, lease.T, lease.A, lease.P].map((v) => v.code), 'fin la plus proche d\'abord, terminés en tête');
    const status = Object.fromEntries(mine(all.items).map((l) => [l.code, l.status]));
    assert.deepEqual(status, { [lease.C.code]: 'ENDED', [lease.B.code]: 'ENDING', [lease.T.code]: 'ACTIVE', [lease.A.code]: 'ACTIVE', [lease.P.code]: 'ACTIVE' });
    assert.equal(mine((await list('running')).items).length, 4);
    assert.deepEqual(mine((await list('ending')).items).map((l) => l.code), [lease.B.code]);
    assert.deepEqual(mine((await list('ended')).items).map((l) => l.code), [lease.C.code]);
    assert.equal((await api('GET', '/leases?view=nimporte', { token: parc })).status, 400);

    const now2 = await summary();
    assert.equal(now2.count - base.count, 4, 'A, B, P et la remorque ; le contrat terminé ne compte pas');
    assert.equal(now2.monthlyRentCents - base.monthlyRentCents, 245_000 + 300_000 + 100_000 + 200_000, 'somme des loyers en cours, sans le terminé');
    assert.equal(now2.endingSoon - base.endingSoon, 1);
    const running = (await list('running')).items.filter((l) => l.endDate);
    const first = running.reduce((min, l) => (new Date(l.endDate) < new Date(min.endDate) ? l : min));
    assert.equal(now2.next.code, first.code, 'prochaine échéance = la fin la plus proche parmi les contrats en cours');
    assert.ok(now2.next.daysLeft >= 0 && now2.next.daysLeft <= 80);
    assert.ok(!(await list('running')).items.some((l) => l.vehicleId === lease.C.id));
  });

  test('alertes de fin de contrat : J-90 puis J-30, lues par le parc et la compta (traitées par le parc), suivent la date', async () => {
    const [b] = await alertsOf(lease.B.id);
    assert.equal(b.type, 'LEASE_END');
    assert.equal(b.thresholdDays, 90);
    assert.equal(b.daysLeft, 80);
    assert.match(b.title, /^Fin de contrat LLD — L.*: échéance le \d{2}\/\d{2}\/\d{4}$/);
    assert.equal(b.costSheet.truck.id, lease.B.id, 'de quoi ouvrir la fiche du camion');
    assert.equal((await alertsOf(lease.A.id)).length, 0, '300 jours : rien à signaler');
    assert.equal((await alertsOf(lease.P.id)).length, 0);

    // Le contrat expire dans 20 jours : l'alerte J-90 est remplacée par une alerte J-30
    ok(await put('truck', lease.B.id, endingIn(20, { monthlyRentCents: 300_000 })));
    const soon = await alertsOf(lease.B.id);
    assert.equal(soon.length, 1);
    assert.equal(soon[0].thresholdDays, 30);
    assert.equal(soon[0].daysLeft, 20);
    // Contrat terminé et non clos : l'alerte reste, au palier « jour J »
    const [ended] = await alertsOf(lease.C.id);
    assert.equal(ended.thresholdDays, 0);
    assert.ok(ended.daysLeft < 0);

    // Qui la voit : le parc et l'administrateur, personne d'autre
    assert.equal((await alertsOf(lease.B.id, admin)).length, 1);
    for (const token of [exploitation, rh]) assert.equal((await alertsOf(lease.B.id, token)).length, 0);
    // La comptabilité les voit, et ne voit qu'elles ; elle ne peut pas les traiter
    const seenByCompta = ok(await api('GET', '/alerts?pageSize=100', { token: compta })).items;
    assert.ok(seenByCompta.some((a) => a.id === soon[0].id));
    assert.ok(seenByCompta.every((a) => a.type === 'LEASE_END'), 'rien d\'autre que les fins de contrat');
    assert.equal(ok(await api('GET', `/alerts/${soon[0].id}`, { token: compta })).id, soon[0].id);
    for (const token of [exploitation, rh]) assert.equal((await api('GET', `/alerts/${soon[0].id}`, { token })).status, 403);
    assert.equal((await api('POST', `/alerts/${soon[0].id}/take`, { token: compta })).status, 403);
    assert.equal((await api('POST', `/alerts/${soon[0].id}/close`, { token: compta, body: { note: 'non' } })).status, 403);
    // Le parc la prend en charge
    assert.equal(ok(await api('POST', `/alerts/${soon[0].id}/take`, { token: parc })).status, 'IN_PROGRESS');

    // Une prolongation (nouvelle date de fin) ferme l'alerte devenue sans objet
    ok(await put('truck', lease.B.id, endingIn(400, { monthlyRentCents: 300_000 })));
    assert.equal((await alertsOf(lease.B.id)).length, 0);
  });

  test('supprimer le contrat (erreur de saisie) : retour en « achat » à vérifier, alerte fermée, trace dans le journal', async () => {
    assert.equal((await alertsOf(lease.C.id)).length, 1);
    const result = ok(await api('DELETE', `/leases/vehicle/truck/${lease.C.id}`, { token: parc }));
    assert.equal(result.lease, null);
    assert.equal((await alertsOf(lease.C.id)).length, 0, 'plus de contrat : plus d\'alerte');
    const sheet = ok(await api('GET', `/cost/trucks/${lease.C.id}`, { token: compta })).sheet;
    assert.equal(sheet.holding, 'ACHAT');
    assert.equal(sheet.monthlyRentCents, 0);
    assert.equal(sheet.toVerify, true);
    assert.equal(sheet.rentStartDate, null);
    assert.equal(sheet.lessor, null);
    assert.equal((await api('DELETE', `/leases/vehicle/truck/${lease.C.id}`, { token: parc })).status, 404, 'déjà supprimé');
    assert.equal((await api('DELETE', `/leases/vehicle/truck/${lease.A.id}`, { token: compta })).status, 403);

    const trace = await prisma.auditLog.findMany({ where: { entity: 'VehicleCostSheet', entityId: sheet.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(trace.map((t) => t.action), ['CREATE', 'UPDATE'], 'création du contrat, puis suppression : tout est écrit');
    assert.equal(trace[1].before.holding, 'LLD', 'l\'ancien contrat reste lisible dans le journal');
    assert.ok(trace[0].userId);
  });

  test('km contractuels : saisis par an ou au total, toujours stockés au total', async () => {
    const k = await truckOf('K');
    const saved = ok(await put('truck', k.id, endingIn(300, { contractKmPerYear: 100_000, rentMonths: 36, rentStartDate: iso(addMonths(addDays(now, 301), -36)) }))).lease;
    assert.equal(saved.contractKm, 300_000, '100 000 km par an x 3 ans');
    assert.equal(saved.contractKmPerYear, 100_000);
    ok(await put('truck', k.id, endingIn(300, { rentMonths: 18, rentStartDate: iso(addMonths(addDays(now, 301), -18)), contractKmPerYear: 90_001 })));
    assert.equal(ok(await api('GET', `/leases/vehicle/truck/${k.id}`, { token: parc })).lease.contractKm, 135_002, '90 001 x 18 / 12');
    const total = ok(await put('truck', k.id, endingIn(300, { contractKm: 150_000 }))).lease;
    assert.equal(total.contractKm, 150_000);
    assert.equal(total.contractKmPerYear, 150_000, '12 mois : le total est aussi le km par an');
    assert.equal((await put('truck', k.id, endingIn(300, { contractKm: 150_000, contractKmPerYear: 100_000 }))).status, 400, 'les deux à la fois : refusé');
    assert.equal((await put('truck', k.id, endingIn(300, { contractKmPerYear: 0 }))).status, 400);
    assert.equal((await put('truck', k.id, endingIn(300, { rentMonths: 240, contractKmPerYear: 900_000 }))).status, 400, 'total au-delà du plafond');
  });

  test('terminer : véhicule restitué, fiche inactive, historique gardé, alerte fermée', async () => {
    const trailer = ok(await api('POST', '/trailers', { token: parc, body: { code: `LR-${suffix}`, plate: `LR-${suffix}`, kind: 'Frigo' } }), 201);
    ok(await put('trailer', trailer.id, endingIn(20, { monthlyRentCents: 150_000, lessor: 'Alpes Bail', contractNumber: 'LLD-9' })));
    assert.equal((await api('GET', `/alerts?trailerId=${trailer.id}&type=LEASE_END`, { token: parc }).then((r) => r.body.items)).length, 1);
    const path = `/leases/vehicle/trailer/${trailer.id}/end`;

    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'INVENTE' } })).status, 400);
    assert.equal((await api('POST', path, { token: parc, body: {} })).status, 400);
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'RETURNED', date: '2000-01-01' } })).status, 400, 'avant le début du contrat');
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'RETURNED', date: 'hier' } })).status, 400);

    const done = ok(await api('POST', path, { token: parc, body: { outcome: 'RETURNED', date: iso(now), note: '  Rendue propre  ' } })).lease;
    assert.equal(done.status, 'CLOSED');
    assert.equal(done.outcome, 'RETURNED');
    assert.equal(iso(new Date(done.closedOn)), iso(now));
    assert.equal(done.closeNote, 'Rendue propre');
    assert.equal(done.active, false);
    assert.equal(done.lessor, 'Alpes Bail', 'le contrat reste lisible');
    assert.equal(done.monthlyRentCents, 150_000);
    assert.equal((await api('GET', `/alerts?trailerId=${trailer.id}&type=LEASE_END`, { token: parc }).then((r) => r.body.items)).length, 0, 'plus d\'alerte');

    // Fiche coûts : gardée mais inactive, plus de calcul
    const sheet = ok(await api('GET', `/cost/trailers/${trailer.id}`, { token: compta }));
    assert.equal(sheet.sheet.active, false);
    assert.equal(sheet.costs, null, 'une fiche inactive ne compte plus dans le prix de revient');
    assert.equal(sheet.sheet.toVerify, true);

    // Consultable dans « Terminés », absente des contrats en cours, hors du récapitulatif
    const closed = ok(await api('GET', '/leases?view=closed', { token: compta })).items;
    assert.ok(closed.some((l) => l.vehicleId === trailer.id && l.status === 'CLOSED'));
    assert.ok(!(await api('GET', '/leases?view=running', { token: parc }).then((r) => r.body.items)).some((l) => l.vehicleId === trailer.id));
    assert.ok(!(await api('GET', '/leases?view=ended', { token: parc }).then((r) => r.body.items)).some((l) => l.vehicleId === trailer.id));
    assert.ok((await api('GET', '/leases?view=all', { token: parc }).then((r) => r.body.items)).some((l) => l.vehicleId === trailer.id));
    // Même si le véhicule est retiré ensuite
    ok(await api('PATCH', `/trailers/${trailer.id}`, { token: parc, body: { status: 'RETIRED' } }));
    assert.ok(ok(await api('GET', '/leases?view=closed', { token: parc })).items.some((l) => l.vehicleId === trailer.id), 'historique gardé');

    // On ne termine pas deux fois, et on ne modifie pas un contrat terminé sans le redéclarer
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'RETURNED' } })).status, 409);
    const trace = await prisma.auditLog.findMany({ where: { entity: 'VehicleCostSheet', entityId: sheet.sheet.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(trace.map((t) => t.action), ['CREATE', 'UPDATE']);
    assert.equal(trace[1].after.leaseOutcome, 'RETURNED');
  });

  test('terminer : restitué avec « Passer le véhicule en Retiré » (refusé si le véhicule est affecté, rien n\'est alors terminé)', async () => {
    const free = await truckOf('R1');
    const kept = await truckOf('R2');
    const assigned = await truckOf('R3');
    for (const t of [free, kept, assigned]) ok(await put('truck', t.id, endingIn(40)));
    const end = (t, body) => api('POST', `/leases/vehicle/truck/${t.id}/end`, { token: parc, body: { outcome: 'RETURNED', ...body } });
    const statusOf = async (t) => (await prisma.truck.findUniqueOrThrow({ where: { id: t.id } })).status;

    // Sans la case : le véhicule garde son statut ; mauvais type : refusé
    ok(await end(kept, { retireVehicle: false }));
    assert.equal(await statusOf(kept), 'AVAILABLE');
    assert.equal((await end(free, { retireVehicle: 'oui' })).status, 400);
    const purchase = await truckOf('R4');
    ok(await put('truck', purchase.id, endingIn(40, { holding: 'LOA' })));
    assert.equal((await api('POST', `/leases/vehicle/truck/${purchase.id}/end`, { token: parc, body: { outcome: 'PURCHASED', purchasePriceCents: 5_000_000, amortizationYears: 5, retireVehicle: true } })).status, 400, 'Retiré ne concerne que la restitution');

    // Véhicule affecté : 409 et le contrat reste ouvert
    const martin = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    const assignment = await prisma.assignment.create({ data: { driverId: martin.id, truckId: assigned.id, startAt: addDays(now, 200), endAt: addDays(now, 202), status: 'PLANNED' } });
    try {
      assert.equal((await end(assigned, { retireVehicle: true })).status, 409);
      assert.equal(await statusOf(assigned), 'AVAILABLE');
      assert.equal(ok(await api('GET', `/leases/vehicle/truck/${assigned.id}`, { token: parc })).lease.status, 'ENDING', 'contrat toujours ouvert (fin dans 40 jours)');
      // Décochée, la restitution passe malgré l'affectation
      ok(await end(assigned, { retireVehicle: false }));
    } finally {
      await prisma.assignment.delete({ where: { id: assignment.id } });
    }

    // Avec la case : contrat terminé et véhicule retiré, dans le journal
    const done = ok(await end(free, { retireVehicle: true })).lease;
    assert.equal(done.status, 'CLOSED');
    assert.equal(await statusOf(free), 'RETIRED');
    const { retiredOn } = await prisma.truck.findUniqueOrThrow({ where: { id: free.id } });
    assert.equal(retiredOn.getTime(), (await prisma.vehicleCostSheet.findUniqueOrThrow({ where: { truckId: free.id } })).leaseEndedOn.getTime() + 86_400_000, 'hors du parc le lendemain de la restitution');
    const trace = await prisma.auditLog.findMany({ where: { entity: 'Truck', entityId: free.id, action: 'UPDATE' } });
    assert.ok(trace.some((t) => t.after?.status === 'RETIRED' && t.before?.status === 'AVAILABLE'));
    assert.ok(ok(await api('GET', '/leases?view=closed', { token: parc })).items.some((l) => l.vehicleId === free.id), 'contrat consultable malgré le véhicule retiré');
    assert.equal((await end(free, { retireVehicle: true })).status, 409, 'déjà terminé');
  });

  test('terminer : option d\'achat levée (LOA) passe en achat au prix de rachat, amorti', async () => {
    const t = await truckOf('X');
    const path = `/leases/vehicle/truck/${t.id}/end`;
    ok(await put('truck', t.id, endingIn(10, { holding: 'LLD', monthlyRentCents: 180_000 })));
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'PURCHASED', purchasePriceCents: 4_000_000, amortizationYears: 5 } })).status, 400, 'pas d\'option d\'achat en LLD');
    ok(await put('truck', t.id, endingIn(10, { holding: 'LOA', monthlyRentCents: 180_000, lessor: 'Rhône Finance' })));
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'PURCHASED' } })).status, 400, 'prix et durée d\'amortissement obligatoires');
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'PURCHASED', purchasePriceCents: 4_000_000 } })).status, 400);
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'PURCHASED', purchasePriceCents: -1, amortizationYears: 5 } })).status, 400);
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'PURCHASED', purchasePriceCents: 4_000_000, amortizationYears: 0 } })).status, 400);

    const done = ok(await api('POST', path, { token: parc, body: { outcome: 'PURCHASED', purchasePriceCents: 4_200_000, amortizationYears: 6, residualValueCents: 900_000 } })).lease;
    assert.equal(done.status, 'CLOSED');
    assert.equal(done.outcome, 'PURCHASED');
    assert.equal(done.holding, 'LOA', 'le contrat était une LOA, même si la fiche est maintenant en achat');
    assert.equal(done.purchase.priceCents, 4_200_000);
    assert.equal(done.active, true);
    const { sheet, costs } = ok(await api('GET', `/cost/trucks/${t.id}`, { token: compta }));
    assert.equal(sheet.holding, 'ACHAT');
    assert.equal(sheet.purchasePriceCents, 4_200_000);
    assert.equal(sheet.amortizationYears, 6);
    assert.equal(sheet.residualValueCents, 900_000);
    assert.equal(sheet.toVerify, true);
    void costs;
    assert.equal((await alertsOf(t.id)).length, 0);
    assert.ok(ok(await api('GET', '/leases?view=closed', { token: parc })).items.some((l) => l.vehicleId === t.id && l.outcome === 'PURCHASED'));
    assert.ok(!(await api('GET', '/leases?view=running', { token: parc }).then((r) => r.body.items)).some((l) => l.vehicleId === t.id));
  });

  test('terminer : prolongation avec nouvelle fin et nouveau loyer', async () => {
    const t = await truckOf('E');
    const path = `/leases/vehicle/truck/${t.id}/end`;
    ok(await put('truck', t.id, endingIn(15, { monthlyRentCents: 200_000 })));
    assert.equal((await alertsOf(t.id)).length, 1);
    const start = ok(await api('GET', `/leases/vehicle/truck/${t.id}`, { token: parc })).lease.startDate.slice(0, 10);
    const endAfter = (months) => iso(addDays(addMonths(utc(start), months), -1));

    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'EXTENDED', endDate: endAfter(24) } })).status, 400, 'nouveau loyer obligatoire');
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'EXTENDED', monthlyRentCents: 210_000 } })).status, 400, 'nouvelle fin obligatoire');
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'EXTENDED', endDate: endAfter(12), monthlyRentCents: 210_000 } })).status, 400, 'pas plus tôt que la fin actuelle');
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'EXTENDED', endDate: iso(addDays(utc(endAfter(24)), 5)), monthlyRentCents: 210_000 } })).status, 400, 'durée en mois entiers');
    assert.equal((await api('POST', path, { token: parc, body: { outcome: 'EXTENDED', endDate: endAfter(300), monthlyRentCents: 210_000 } })).status, 400, 'durée plafonnée');

    const done = ok(await api('POST', path, { token: parc, body: { outcome: 'EXTENDED', endDate: endAfter(24), monthlyRentCents: 210_000 } })).lease;
    assert.equal(done.durationMonths, 24);
    assert.equal(done.endDate.slice(0, 10), endAfter(24));
    assert.equal(done.monthlyRentCents, 210_000);
    assert.equal(done.status, 'ACTIVE', 'le contrat continue');
    assert.equal(done.outcome, null);
    assert.equal(done.active, true);
    assert.equal((await alertsOf(t.id)).length, 0, 'l\'alerte de l\'ancienne échéance se ferme');
    const sheet = ok(await api('GET', `/cost/trucks/${t.id}`, { token: compta })).sheet;
    assert.equal(sheet.monthlyRentCents, 210_000, 'le nouveau loyer est celui de la fiche coûts');
    assert.equal(sheet.rentMonths, 24);
    assert.equal(sheet.toVerify, true, 'loyer modifié : à vérifier par la compta');
    // Prolonger un contrat échu fonctionne aussi
    const late = await truckOf('Y');
    ok(await put('truck', late.id, endingIn(-30, { monthlyRentCents: 200_000 })));
    const lateStart = ok(await api('GET', `/leases/vehicle/truck/${late.id}`, { token: parc })).lease;
    assert.equal(lateStart.status, 'ENDED');
    const lateEnd = iso(addDays(addMonths(utc(lateStart.startDate.slice(0, 10)), 24), -1));
    assert.equal(ok(await api('POST', `/leases/vehicle/truck/${late.id}/end`, { token: parc, body: { outcome: 'EXTENDED', endDate: lateEnd, monthlyRentCents: 200_000 } })).lease.status, 'ACTIVE');
    assert.equal((await api('POST', `/leases/vehicle/truck/${lease.A.id}x/end`, { token: parc, body: { outcome: 'RETURNED' } })).status, 400);
    assert.equal((await api('POST', `/leases/vehicle/truck/${(await truckOf('N')).id}/end`, { token: parc, body: { outcome: 'RETURNED' } })).status, 404, 'pas de contrat');
  });

  test('un contrat terminé se supprime (erreur de saisie) et peut être redéclaré', async () => {
    const t = await truckOf('R');
    ok(await put('truck', t.id, endingIn(100, { monthlyRentCents: 220_000 })));
    ok(await api('POST', `/leases/vehicle/truck/${t.id}/end`, { token: parc, body: { outcome: 'RETURNED' } }));
    // Un nouveau contrat sur le même véhicule repart d'une fiche active, sans issue
    const again = ok(await put('truck', t.id, endingIn(200, { monthlyRentCents: 230_000 }))).lease;
    assert.equal(again.status, 'ACTIVE');
    assert.equal(again.outcome, null);
    assert.equal(again.active, true);
    ok(await api('POST', `/leases/vehicle/truck/${t.id}/end`, { token: parc, body: { outcome: 'RETURNED' } }));
    assert.equal(ok(await api('DELETE', `/leases/vehicle/truck/${t.id}`, { token: parc })).lease, null);
    const sheet = ok(await api('GET', `/cost/trucks/${t.id}`, { token: compta })).sheet;
    assert.equal(sheet.holding, 'ACHAT');
    assert.equal(sheet.active, true);
    assert.equal(sheet.leaseOutcome, null);
  });

  test('véhicule retiré : ni dans la liste, ni d\'alerte', async () => {
    ok(await put('truck', lease.P.id, endingIn(10)));
    assert.equal((await alertsOf(lease.P.id)).length, 1);
    ok(await api('PATCH', `/trucks/${lease.P.id}`, { token: parc, body: { status: 'RETIRED' } }));
    assert.equal((await alertsOf(lease.P.id)).length, 0);
    const list = ok(await api('GET', '/leases', { token: parc })).items;
    assert.ok(!list.some((l) => l.vehicleId === lease.P.id));
  });

  test('documents du contrat : contrat, échéancier et avenant se rangent sur le véhicule', async () => {
    for (const type of ['CONTRAT_LOCATION', 'ECHEANCIER_LOCATION', 'AVENANT_LOCATION']) {
      const form = new FormData();
      form.append('type', type);
      form.append('number', `${type}-1`);
      ok(await api('POST', `/trucks/${lease.A.id}/documents`, { token: parc, form }), 201);
    }
    const form = new FormData();
    form.append('type', 'CONTRAT_INVENTE');
    assert.equal((await api('POST', `/trucks/${lease.A.id}/documents`, { token: parc, form })).status, 400);
    const docs = ok(await api('GET', `/trucks/${lease.A.id}/documents`, { token: parc }));
    assert.deepEqual(docs.map((d) => d.type).sort(), ['AVENANT_LOCATION', 'CONTRAT_LOCATION', 'ECHEANCIER_LOCATION']);
    assert.ok(docs.every((d) => d.status === 'NO_EXPIRY'), 'sans échéance : aucune alerte de document');
  });
});
