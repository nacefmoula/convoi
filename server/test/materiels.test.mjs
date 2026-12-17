// Matériels : droits, validation, affectation (historique), contrôles périodiques et document joint, alertes J-30 et échu, journal.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { controlStatus } from '../dist/common/equipment.js';
import { api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const day = (days) => addDays(today(), days).toISOString().slice(0, 10);

test('état du contrôle : à 30 jours ou moins = bientôt, le jour même encore à faire, au lendemain échu', () => {
  const now = today();
  assert.equal(controlStatus(null, now).status, 'NONE');
  assert.equal(controlStatus(addDays(now, 31), now).status, 'OK');
  assert.equal(controlStatus(addDays(now, 30), now).status, 'SOON');
  assert.deepEqual(controlStatus(now, now), { status: 'SOON', daysLeft: 0 });
  assert.deepEqual(controlStatus(addDays(now, -1), now), { status: 'OVERDUE', daysLeft: -1 });
});

describe('matériels', () => {
  let admin, parc, exploitation, rh, compta, martin, petit;
  const suffix = String(run).slice(-7);
  const name = (label) => `Test ${label} ${suffix}`;
  const pdf = () => new Blob(['%PDF-1.4\n% rapport de contrôle de test\n'], { type: 'application/pdf' });
  const controlForm = (fields, file) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    if (file) form.append('file', file, 'rapport.pdf');
    return form;
  };
  let truckA, truckB, trailer;
  const create = async (label, extra = {}, token = parc) => ok(await api('POST', '/equipment', { token, body: { category: 'EXTINGUISHER', name: name(label), ...extra } }), 201);
  const alertsOf = async (id, token = parc, status) =>
    ok(await api('GET', `/alerts?type=EQUIPMENT_CONTROL&pageSize=200${status ? `&status=${status}` : ''}`, { token })).items.filter((a) => a.equipmentId === id);
  const trace = (entity, entityId) => prisma.auditLog.findMany({ where: { entity, entityId }, orderBy: { createdAt: 'asc' } });

  before(async () => {
    await startApi();
    const token = async (who) => (await login(`${who}@convoi.example`)).accessToken;
    [admin, parc, exploitation, rh, compta] = [await token('admin'), await token('parc'), await token('exploitation'), await token('rh'), await token('compta')];
    martin = (await login('m.martin@convoi.example', { device: device(`mat-${run}`) })).accessToken;
    petit = (await login('l.petit@convoi.example', { device: device(`mat-p-${run}`) })).accessToken;
    truckA = ok(await api('POST', '/trucks', { token: parc, body: { code: `ME${suffix}`, plate: `ME${suffix}`, brand: 'DAF', model: 'XF' } }), 201);
    truckB = ok(await api('POST', '/trucks', { token: parc, body: { code: `MF${suffix}`, plate: `MF${suffix}`, brand: 'DAF', model: 'XF' } }), 201);
    trailer = ok(await api('POST', '/trailers', { token: parc, body: { code: `MR${suffix}`, plate: `MR${suffix}`, kind: 'Benne' } }), 201);
  });
  after(stopApi);

  test('droits : le parc et l\'administrateur modifient, l\'exploitation lit, personne d\'autre', async () => {
    const item = await create('droits');
    const id = item.id;
    const writes = [
      ['POST', '/equipment', { category: 'VEST', name: 'x' }], ['PATCH', `/equipment/${id}`, { notes: 'x' }], ['DELETE', `/equipment/${id}`],
      ['POST', `/equipment/${id}/assign`, { truckId: truckA.id }], ['POST', `/equipment/${id}/unassign`, {}],
    ];
    for (const [method, path, body] of writes) {
      assert.equal((await api(method, path, { body })).status, 401, `${method} ${path} sans jeton`);
      for (const token of [exploitation, rh, compta, martin]) assert.equal((await api(method, path, { token, body })).status, 403, `${method} ${path}`);
    }
    assert.equal((await api('POST', `/equipment/${id}/controls`, { token: exploitation, form: controlForm({ performedAt: day(-1) }) })).status, 403);
    for (const token of [parc, admin, exploitation]) {
      ok(await api('GET', '/equipment', { token }));
      assert.equal(ok(await api('GET', `/equipment/${id}`, { token })).id, id);
    }
    for (const token of [rh, compta, martin]) {
      assert.equal((await api('GET', '/equipment', { token })).status, 403);
      assert.equal((await api('GET', `/equipment/${id}`, { token })).status, 403);
    }
    assert.equal((await api('GET', '/equipment')).status, 401);
    // L'administrateur modifie comme le parc
    ok(await api('PATCH', `/equipment/${id}`, { token: admin, body: { notes: 'Vu par l\'administrateur' } }));
  });

  test('création : champs validés, valeur en centimes, journal', async () => {
    const bad = (body) => api('POST', '/equipment', { token: parc, body });
    assert.equal((await bad({ name: 'Sans catégorie' })).status, 400);
    assert.equal((await bad({ category: 'AUTO', name: 'Catégorie inconnue' })).status, 400);
    assert.equal((await bad({ category: 'VEST', name: '   ' })).status, 400, 'désignation vide');
    assert.equal((await bad({ category: 'VEST', name: 'x'.repeat(121) })).status, 400);
    assert.equal((await bad({ category: 'VEST', name: 'Gilet', valueCents: -1 })).status, 400);
    assert.equal((await bad({ category: 'VEST', name: 'Gilet', valueCents: 12.5 })).status, 400, 'centimes entiers');
    assert.equal((await bad({ category: 'VEST', name: 'Gilet', controlEveryMonths: 0 })).status, 400);
    assert.equal((await bad({ category: 'VEST', name: 'Gilet', purchasedAt: '2026-13-40' })).status, 400);
    assert.equal((await bad({ category: 'VEST', name: 'Gilet', nextControlAt: 'bientôt' })).status, 400);
    assert.equal((await bad({ category: 'VEST', name: 'Gilet', condition: 'CASSE' })).status, 400);

    const item = await create('complet', { serialNumber: ' EXT-9 ', purchasedAt: day(-100), valueCents: 8900, condition: 'NEW', notes: 'Cabine', controlEveryMonths: 12, nextControlAt: day(300) });
    assert.equal(item.serialNumber, 'EXT-9', 'espaces retirés');
    assert.equal(item.valueCents, 8900);
    assert.equal(item.condition, 'NEW');
    assert.equal(item.current, null);
    assert.equal(item.control.status, 'OK');
    assert.deepEqual(item.history, []);
    assert.deepEqual(item.controls, []);
    const plain = await create('minimal', { category: 'OTHER' });
    assert.equal(plain.condition, 'GOOD', 'bon état par défaut');
    assert.equal(plain.control.status, 'NONE');
    assert.deepEqual((await trace('Equipment', item.id)).map((t) => t.action), ['CREATE']);

    // Modification : champs effaçables avec null, champs obligatoires non
    const edited = ok(await api('PATCH', `/equipment/${item.id}`, { token: parc, body: { notes: null, valueCents: null, name: name('complet 2'), condition: 'WORN' } }));
    assert.equal(edited.notes, null);
    assert.equal(edited.valueCents, null);
    assert.equal(edited.condition, 'WORN');
    assert.equal((await api('PATCH', `/equipment/${item.id}`, { token: parc, body: { name: null } })).status, 400);
    assert.equal((await api('PATCH', `/equipment/${item.id}`, { token: parc, body: { condition: null } })).status, 400);
    assert.equal((await api('PATCH', '/equipment/00000000-0000-4000-8000-000000000999', { token: parc, body: { notes: 'x' } })).status, 404);
    assert.equal((await api('GET', '/equipment/pas-un-id', { token: parc })).status, 400);
    const log = await trace('Equipment', item.id);
    assert.deepEqual(log.map((t) => t.action), ['CREATE', 'UPDATE']);
    assert.equal(log[1].before.valueCents, 8900);
    assert.equal(log[1].after.valueCents, null);
  });

  test('affectation : un seul véhicule à la fois, historique, hors service', async () => {
    const item = await create('affectation');
    const url = `/equipment/${item.id}`;
    const assign = (body, token = parc) => api('POST', `${url}/assign`, { token, body });
    assert.equal((await assign({})).status, 400, 'aucun véhicule');
    assert.equal((await assign({ truckId: truckA.id, trailerId: trailer.id })).status, 400, 'deux véhicules');
    assert.equal((await assign({ truckId: 'pas-un-id' })).status, 400);
    assert.equal((await assign({ truckId: '00000000-0000-4000-8000-000000000999' })).status, 404);
    assert.equal((await assign({ trailerId: truckA.id })).status, 404, 'un camion n\'est pas une remorque');

    const onA = ok(await assign({ truckId: truckA.id, note: 'Cabine' }));
    assert.equal(onA.current.vehicle.id, truckA.id);
    assert.equal(onA.current.vehicle.kind, 'truck');
    assert.equal(onA.history.length, 1);
    assert.equal(onA.history[0].endedAt, null);
    assert.equal(onA.history[0].note, 'Cabine');
    assert.ok(onA.history[0].assignedBy.firstName);
    assert.equal((await assign({ truckId: truckA.id })).status, 409, 'déjà sur ce véhicule');

    // Changer de véhicule : l'ancienne affectation est close, une seule reste ouverte
    const onB = ok(await assign({ trailerId: trailer.id }));
    assert.equal(onB.current.vehicle.kind, 'trailer');
    assert.equal(onB.history.length, 2);
    assert.equal(onB.history.filter((h) => !h.endedAt).length, 1);
    assert.ok(onB.history.find((h) => h.vehicle.id === truckA.id).endedAt, 'l\'ancienne est close');
    assert.equal(await prisma.equipmentAssignment.count({ where: { equipmentId: item.id, endedAt: null } }), 1);
    // La base elle-même refuse deux affectations ouvertes et une affectation sans véhicule
    await assert.rejects(prisma.equipmentAssignment.create({ data: { equipmentId: item.id, truckId: truckB.id } }));
    await assert.rejects(prisma.equipmentAssignment.create({ data: { equipmentId: item.id, truckId: truckB.id, trailerId: trailer.id, endedAt: new Date() } }));
    await assert.rejects(prisma.equipmentAssignment.create({ data: { equipmentId: item.id, endedAt: new Date() } }));

    // Filtres : par véhicule, affectés / non affectés
    const onTrailer = ok(await api('GET', `/equipment?trailerId=${trailer.id}&q=${suffix}`, { token: exploitation }));
    assert.deepEqual(onTrailer.items.map((i) => i.id), [item.id]);
    assert.equal(ok(await api('GET', `/equipment?truckId=${truckA.id}`, { token: parc })).total, 0, 'plus sur le camion');
    assert.ok(ok(await api('GET', `/equipment?view=assigned&q=${suffix}`, { token: parc })).items.some((i) => i.id === item.id));
    assert.ok(!ok(await api('GET', `/equipment?view=unassigned&q=${suffix}`, { token: parc })).items.some((i) => i.id === item.id));

    // Retirer du véhicule
    const free = ok(await api('POST', `${url}/unassign`, { token: parc, body: { note: 'Rentré à l\'atelier' } }));
    assert.equal(free.current, null);
    assert.equal(free.history[0].note, 'Rentré à l\'atelier');
    assert.equal((await api('POST', `${url}/unassign`, { token: parc, body: {} })).status, 409, 'plus affecté');
    assert.ok(ok(await api('GET', `/equipment?view=unassigned&q=${suffix}`, { token: parc })).items.some((i) => i.id === item.id));

    // Véhicule retiré : plus d'affectation
    const retired = ok(await api('POST', '/trucks', { token: parc, body: { code: `MX${suffix}`, plate: `MX${suffix}`, brand: 'DAF', model: 'XF' } }), 201);
    ok(await api('PATCH', `/trucks/${retired.id}`, { token: parc, body: { status: 'RETIRED' } }));
    assert.equal((await assign({ truckId: retired.id })).status, 409);

    // Hors service : il quitte son véhicule et on ne l'affecte plus
    ok(await assign({ truckId: truckB.id }));
    const out = ok(await api('PATCH', url, { token: parc, body: { condition: 'OUT_OF_SERVICE' } }));
    assert.equal(out.current, null);
    assert.equal(out.history[0].note, 'Passé hors service');
    assert.equal(out.control.status, 'NONE');
    assert.equal((await assign({ truckId: truckA.id })).status, 409);

    // Journal : chaque ouverture et fermeture
    const log = await prisma.auditLog.findMany({ where: { entity: 'EquipmentAssignment', entityId: { in: out.history.map((h) => h.id) } } });
    assert.equal(log.filter((t) => t.action === 'CREATE').length, 3);
    assert.equal(log.filter((t) => t.action === 'UPDATE').length, 3);
  });

  test('contrôle : prochaine date, document joint, saisie d\'historique, validation', async () => {
    const item = await create('contrôle', { controlEveryMonths: 12, nextControlAt: day(10) });
    const url = `/equipment/${item.id}/controls`;
    const post = (fields, file, token = parc) => api('POST', url, { token, form: controlForm(fields, file) });
    assert.equal((await post({})).status, 400, 'date obligatoire');
    assert.equal((await post({ performedAt: 'hier' })).status, 400);
    assert.equal((await post({ performedAt: day(1) })).status, 400, 'pas dans le futur');
    assert.equal((await post({ performedAt: day(-5), nextControlAt: day(-5) })).status, 400, 'prochain contrôle après le contrôle');
    assert.equal((await post({ performedAt: day(-5), nextControlAt: day(-9) })).status, 400);
    const text = new Blob(['ce n\'est pas un pdf'], { type: 'application/pdf' });
    assert.equal((await post({ performedAt: day(-5) }, text)).status, 400, 'type vérifié sur le contenu');
    assert.equal((await api('GET', `/equipment/${item.id}`, { token: parc })).body.controls.length, 0, 'rien d\'enregistré en cas de refus');

    // Sans date de prochain contrôle : la périodicité (12 mois) la donne
    const first = ok(await post({ performedAt: day(-5), note: 'Conforme' }, pdf()), 201);
    const expected = new Date(`${day(-5)}T00:00:00Z`);
    expected.setUTCFullYear(expected.getUTCFullYear() + 1);
    assert.equal(first.nextControlAt.slice(0, 10), expected.toISOString().slice(0, 10));
    assert.equal(first.control.status, 'OK');
    assert.equal(first.controls.length, 1);
    const [control] = first.controls;
    assert.equal(control.note, 'Conforme');
    assert.equal(control.file.originalName, 'rapport.pdf');
    assert.equal(control.file.mimeType, 'application/pdf');
    assert.ok(control.createdBy.firstName);
    // Le document est lisible par le parc et l'exploitation, pas par les autres
    for (const token of [parc, exploitation, admin]) assert.equal((await api('GET', `/files/${control.file.id}`, { token })).status, 200);
    for (const token of [rh, compta, martin]) assert.equal((await api('GET', `/files/${control.file.id}`, { token })).status, 403);

    // Date indiquée : elle l'emporte
    const second = ok(await post({ performedAt: day(-2), nextControlAt: day(40) }), 201);
    assert.equal(second.nextControlAt.slice(0, 10), day(40));
    // Saisie d'un ancien contrôle : conservé dans l'historique, sans toucher à la date du prochain
    const older = ok(await post({ performedAt: day(-400), nextControlAt: day(-35) }), 201);
    assert.equal(older.nextControlAt.slice(0, 10), day(40));
    assert.equal(older.controls.length, 3);
    assert.deepEqual(older.controls.map((c) => c.performedAt.slice(0, 10)), [day(-2), day(-5), day(-400)], 'du plus récent au plus ancien');
    const log = await trace('EquipmentControl', control.id);
    assert.deepEqual(log.map((t) => t.action), ['CREATE']);
    assert.ok((await trace('Equipment', item.id)).some((t) => t.action === 'UPDATE' && t.after.nextControlAt?.startsWith(day(40))));

    // Sans périodicité ni date : plus de contrôle prévu
    const single = await create('sans périodicité', { nextControlAt: day(5) });
    const done = ok(await api('POST', `/equipment/${single.id}/controls`, { token: parc, form: controlForm({ performedAt: day(0) }) }), 201);
    assert.equal(done.nextControlAt, null);
    assert.equal(done.control.status, 'NONE');
    // Hors service : plus de contrôle
    ok(await api('PATCH', `/equipment/${single.id}`, { token: parc, body: { condition: 'OUT_OF_SERVICE' } }));
    assert.equal((await api('POST', `/equipment/${single.id}/controls`, { token: parc, form: controlForm({ performedAt: day(0) }) })).status, 409);
    assert.equal((await api('POST', '/equipment/00000000-0000-4000-8000-000000000999/controls', { token: parc, form: controlForm({ performedAt: day(0) }) })).status, 404);
  });

  test('alertes : J-30 puis échu dans « À traiter » du parc, close dès que le contrôle est enregistré', async () => {
    const far = await create('loin', { nextControlAt: day(31) });
    assert.equal((await alertsOf(far.id)).length, 0, 'à 31 jours : rien');
    const soon = await create('bientôt', { nextControlAt: day(30), serialNumber: 'S-30' });
    const [alert] = await alertsOf(soon.id);
    assert.ok(alert, 'à 30 jours : alerte');
    assert.equal(alert.thresholdDays, 30);
    assert.equal(alert.daysLeft, 30);
    assert.equal(alert.type, 'EQUIPMENT_CONTROL');
    assert.equal(alert.equipment.id, soon.id);
    assert.match(alert.title, /Contrôle périodique — Test bientôt .* n° S-30 : échéance le /);

    const late = await create('échu', { nextControlAt: day(-4) });
    const [overdue] = await alertsOf(late.id);
    assert.equal(overdue.thresholdDays, 0);
    assert.equal(overdue.daysLeft, -4);

    // Visibles du parc et de l'administrateur ; pas des autres rôles
    assert.equal((await alertsOf(soon.id, admin)).length, 1);
    for (const token of [exploitation, rh, compta]) assert.equal((await alertsOf(soon.id, token)).length, 0);
    // Le parc la traite, l'exploitation ne le peut pas
    assert.equal((await api('POST', `/alerts/${overdue.id}/take`, { token: exploitation })).status, 403);
    assert.equal((await api('POST', `/alerts/${overdue.id}/take`, { token: parc })).status, 200);

    // Corriger la date : l'ancienne alerte se ferme, une nouvelle s'ouvre au bon palier
    ok(await api('PATCH', `/equipment/${soon.id}`, { token: parc, body: { nextControlAt: day(-1) } }));
    const moved = await alertsOf(soon.id);
    assert.equal(moved.length, 1);
    assert.equal(moved[0].thresholdDays, 0);
    assert.notEqual(moved[0].id, alert.id);

    // Contrôle enregistré : la date repart, l'alerte se ferme
    ok(await api('POST', `/equipment/${late.id}/controls`, { token: parc, form: controlForm({ performedAt: day(0), nextControlAt: day(365) }, pdf()) }), 201);
    assert.equal((await alertsOf(late.id)).length, 0);
    assert.equal((await alertsOf(late.id, parc, 'CLOSED')).length, 1, 'fermée, pas supprimée');

    // Hors service : plus d'alerte ; effacer la date aussi
    ok(await api('PATCH', `/equipment/${soon.id}`, { token: parc, body: { condition: 'OUT_OF_SERVICE' } }));
    assert.equal((await alertsOf(soon.id)).length, 0);
    const cleared = await create('effacée', { nextControlAt: day(3) });
    assert.equal((await alertsOf(cleared.id)).length, 1);
    ok(await api('PATCH', `/equipment/${cleared.id}`, { token: parc, body: { nextControlAt: null } }));
    assert.equal((await alertsOf(cleared.id)).length, 0);

    // Liste : « contrôle » = échu ou à moins de 30 jours ; synthèse du parc de matériels
    const list = ok(await api('GET', `/equipment?view=control&q=${suffix}`, { token: exploitation }));
    const ids = list.items.map((i) => i.id);
    assert.ok(ids.includes(cleared.id) === false && !ids.includes(far.id) && !ids.includes(soon.id) && !ids.includes(late.id));
    const stale = await create('à refaire', { nextControlAt: day(-20) });
    const overdueList = ok(await api('GET', `/equipment?view=overdue&q=${suffix}`, { token: parc }));
    assert.ok(overdueList.items.some((i) => i.id === stale.id));
    assert.ok(overdueList.items.every((i) => i.control.status === 'OVERDUE'));
    const sorted = ok(await api('GET', `/equipment?q=${suffix}&pageSize=200`, { token: parc })).items.flatMap((i) => (i.nextControlAt ? [i.nextControlAt] : []));
    assert.deepEqual(sorted, [...sorted].sort(), 'les contrôles les plus proches d\'abord');
    const { summary } = ok(await api('GET', '/equipment', { token: parc }));
    assert.ok(summary.overdue >= 1 && summary.total >= 10);
    assert.equal((await api('GET', '/equipment?view=autre', { token: parc })).status, 400);
    assert.equal((await api('GET', '/equipment?category=VOITURE', { token: parc })).status, 400);
  });

  test('suppression : seulement sans historique ; journal', async () => {
    const fresh = await create('à effacer');
    assert.equal((await api('DELETE', `/equipment/${fresh.id}`, { token: exploitation })).status, 403);
    assert.equal((await api('DELETE', `/equipment/${fresh.id}`, { token: parc })).status, 204);
    assert.equal((await api('GET', `/equipment/${fresh.id}`, { token: parc })).status, 404);
    assert.deepEqual((await trace('Equipment', fresh.id)).map((t) => t.action), ['CREATE', 'DELETE']);
    assert.equal((await api('DELETE', `/equipment/${fresh.id}`, { token: parc })).status, 404);

    // Une alerte ouverte part avec le matériel
    const alerted = await create('alerté', { nextControlAt: day(2) });
    assert.equal((await alertsOf(alerted.id)).length, 1);
    assert.equal((await api('DELETE', `/equipment/${alerted.id}`, { token: parc })).status, 204);
    assert.equal(await prisma.alert.count({ where: { equipmentId: alerted.id } }), 0);

    // Affecté un jour, contrôlé un jour : il se garde (hors service)
    const used = await create('historique');
    ok(await api('POST', `/equipment/${used.id}/assign`, { token: parc, body: { truckId: truckA.id } }));
    ok(await api('POST', `/equipment/${used.id}/unassign`, { token: parc, body: {} }));
    assert.equal((await api('DELETE', `/equipment/${used.id}`, { token: parc })).status, 409);
    const checked = await create('contrôlé');
    ok(await api('POST', `/equipment/${checked.id}/controls`, { token: parc, form: controlForm({ performedAt: day(-1) }) }), 201);
    assert.equal((await api('DELETE', `/equipment/${checked.id}`, { token: parc })).status, 409);
  });

  test('affectation : avertissement non bloquant si un matériel du camion ou de la remorque a un contrôle échu', async () => {
    const truck = ok(await api('POST', '/trucks', { token: parc, body: { code: `MW${suffix}`, plate: `MW${suffix}`, brand: 'DAF', model: 'XF' } }), 201);
    const rem = ok(await api('POST', '/trailers', { token: parc, body: { code: `MV${suffix}`, plate: `MV${suffix}`, kind: 'Benne' } }), 201);
    const onTruck = await create('échu camion', { nextControlAt: day(-3) });
    const onTrailer = await create('échu remorque', { nextControlAt: day(-10), category: 'STRAPS' });
    const fine = await create('à jour', { nextControlAt: day(100) });
    for (const [item, vehicle] of [[onTruck, { truckId: truck.id }], [onTrailer, { trailerId: rem.id }], [fine, { truckId: truck.id }]]) {
      ok(await api('POST', `/equipment/${item.id}/assign`, { token: parc, body: vehicle }));
    }
    const driver = (await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } })).id;
    const petitId = (await prisma.driver.findFirstOrThrow({ where: { user: { email: 'l.petit@convoi.example' } } })).id;
    // Reste d'un essai précédent sur cette base : les affectations lointaines de ce test sont retirées
    await prisma.assignment.deleteMany({ where: { driverId: { in: [driver, petitId] }, startAt: { gt: addDays(today(), 400) } } });
    const body = { driverId: driver, truckId: truck.id, trailerId: rem.id, from: day(500), to: day(501) };
    // Posée par le bureau : l'affectation est créée (pas de blocage), la réponse prévient
    const created = ok(await api('POST', '/assignments', { token: exploitation, body }), 201);
    assert.equal(created.status, 'PLANNED');
    assert.deepEqual(created.equipmentWarnings.map((w) => w.id).sort(), [onTruck.id, onTrailer.id].sort());
    const warning = created.equipmentWarnings.find((w) => w.id === onTruck.id);
    assert.equal(warning.category, 'EXTINGUISHER');
    assert.equal(warning.vehicleCode, truck.code);
    assert.equal(warning.daysOverdue, 3);
    // Visible dans la liste et la fiche de l'affectation (bureau : exploitation et parc)
    for (const token of [exploitation, parc]) {
      const listed = ok(await api('GET', `/assignments?driverId=${driver}&truckId=${truck.id}`, { token })).items.find((a) => a.id === created.id);
      assert.equal(listed.equipmentWarnings.length, 2);
      assert.equal(ok(await api('GET', `/assignments/${created.id}`, { token })).equipmentWarnings.length, 2);
    }
    // Contrôle enregistré : l'avertissement disparaît
    ok(await api('POST', `/equipment/${onTruck.id}/controls`, { token: parc, form: controlForm({ performedAt: day(0), nextControlAt: day(300) }) }), 201);
    assert.deepEqual(ok(await api('GET', `/assignments/${created.id}`, { token: exploitation })).equipmentWarnings.map((w) => w.id), [onTrailer.id]);
    // Hors service : plus d'avertissement ; affectation terminée : aucun
    ok(await api('PATCH', `/equipment/${onTrailer.id}`, { token: parc, body: { condition: 'OUT_OF_SERVICE' } }));
    assert.deepEqual(ok(await api('GET', `/assignments/${created.id}`, { token: exploitation })).equipmentWarnings, []);
    const late = await create('encore échu', { nextControlAt: day(-1) });
    ok(await api('POST', `/equipment/${late.id}/assign`, { token: parc, body: { truckId: truck.id } }));
    assert.equal(ok(await api('GET', `/assignments/${created.id}`, { token: exploitation })).equipmentWarnings.length, 1);
    ok(await api('POST', `/assignments/${created.id}/end`, { token: exploitation }));
    assert.deepEqual(ok(await api('GET', `/assignments/${created.id}`, { token: exploitation })).equipmentWarnings, [], 'terminée : rien');

    // Choix du conducteur : l'affectation passe, et le bureau voit l'avertissement dans la liste
    const own = ok(await api('POST', '/me/assignments', { token: petit, body: { from: day(600), to: day(601), truckId: truck.id } }), 201);
    assert.equal(JSON.stringify(own).includes('equipmentWarnings'), false, 'rien de tel côté conducteur');
    const seen = ok(await api('GET', `/assignments?truckId=${truck.id}&status=PLANNED`, { token: exploitation })).items.find((a) => a.id === own.id);
    assert.deepEqual(seen.equipmentWarnings.map((w) => w.id), [late.id]);
    for (const path of ['/me/assignments/current', '/me/available-vehicles?from=' + day(700) + '&to=' + day(701)]) {
      assert.equal(JSON.stringify((await api('GET', path, { token: petit })).body ?? '').includes('equipmentWarnings'), false, path);
    }
    ok(await api('POST', `/assignments/${own.id}/end`, { token: exploitation }));
  });

  test('véhicule retiré : ses matériels sont détachés, dans le journal', async () => {
    const make = async (label) => ok(await api('POST', '/trucks', { token: parc, body: { code: `MQ${label}${suffix}`, plate: `MQ${label}${suffix}`, brand: 'DAF', model: 'XF' } }), 201);
    const fit = async (truck, label) => {
      const item = await create(label);
      ok(await api('POST', `/equipment/${item.id}/assign`, { token: parc, body: { truckId: truck.id } }));
      return item;
    };
    // Depuis la fiche du véhicule
    const a = await make('A');
    const [one, two] = [await fit(a, 'retrait 1'), await fit(a, 'retrait 2')];
    const other = await create('autre véhicule');
    ok(await api('POST', `/equipment/${other.id}/assign`, { token: parc, body: { truckId: truckB.id } }));
    ok(await api('PATCH', `/trucks/${a.id}`, { token: parc, body: { status: 'RETIRED' } }));
    for (const item of [one, two]) {
      const sheet = ok(await api('GET', `/equipment/${item.id}`, { token: parc }));
      assert.equal(sheet.current, null);
      assert.equal(sheet.history[0].note, 'Véhicule retiré du parc');
      assert.ok(sheet.history[0].endedAt);
      const log = await trace('EquipmentAssignment', sheet.history[0].id);
      assert.deepEqual(log.map((t) => t.action), ['CREATE', 'UPDATE'], 'fermeture écrite dans le journal');
      assert.equal(log[1].before.endedAt, null);
      assert.ok(log[1].after.endedAt);
    }
    assert.equal(ok(await api('GET', `/equipment/${other.id}`, { token: parc })).current.vehicle.id, truckB.id, 'les autres ne bougent pas');
    assert.equal((await api('POST', `/equipment/${one.id}/assign`, { token: parc, body: { truckId: a.id } })).status, 409, 'plus d\'affectation à un véhicule retiré');
    // Remettre le même statut ne refait rien (pas de nouvelle ligne de journal)
    const before = await prisma.auditLog.count({ where: { entity: 'EquipmentAssignment' } });
    ok(await api('PATCH', `/trucks/${a.id}`, { token: parc, body: { status: 'RETIRED', notes: undefined } }));
    assert.equal(await prisma.auditLog.count({ where: { entity: 'EquipmentAssignment' } }), before);

    // Remorque retirée
    const rem = ok(await api('POST', '/trailers', { token: parc, body: { code: `MZ${suffix}`, plate: `MZ${suffix}`, kind: 'Benne' } }), 201);
    const strap = await create('sangles remorque', { category: 'STRAPS' });
    ok(await api('POST', `/equipment/${strap.id}/assign`, { token: parc, body: { trailerId: rem.id } }));
    ok(await api('PATCH', `/trailers/${rem.id}`, { token: parc, body: { status: 'RETIRED' } }));
    assert.equal(ok(await api('GET', `/equipment/${strap.id}`, { token: parc })).current, null);

    // Restitution d'un véhicule en LLD avec « Passer en Retiré » : même chose
    const leased = await make('L');
    const item = await fit(leased, 'retrait LLD');
    const start = addDays(today(), -100).toISOString().slice(0, 10);
    ok(await api('PUT', `/leases/vehicle/truck/${leased.id}`, { token: parc, body: { holding: 'LLD', rentStartDate: start, rentMonths: 12, monthlyRentCents: 200_000 } }));
    ok(await api('POST', `/leases/vehicle/truck/${leased.id}/end`, { token: parc, body: { outcome: 'RETURNED', retireVehicle: true } }));
    assert.equal(ok(await api('GET', `/equipment/${item.id}`, { token: parc })).current, null);
    // Sans la case, le véhicule reste, et son matériel aussi
    const kept = await make('K');
    const stays = await fit(kept, 'reste en place');
    ok(await api('PUT', `/leases/vehicle/truck/${kept.id}`, { token: parc, body: { holding: 'LLD', rentStartDate: start, rentMonths: 12, monthlyRentCents: 200_000 } }));
    ok(await api('POST', `/leases/vehicle/truck/${kept.id}/end`, { token: parc, body: { outcome: 'RETURNED', retireVehicle: false } }));
    assert.equal(ok(await api('GET', `/equipment/${stays.id}`, { token: parc })).current.vehicle.id, kept.id);
  });

  test('suppression du dernier contrôle : droits, confirmation côté écran, journal, recalcul du prochain contrôle', async () => {
    const item = await create('suppression contrôle', { controlEveryMonths: 12, nextControlAt: day(-30) });
    const url = (id) => `/equipment/${item.id}/controls/${id}`;
    const add = async (fields, file) => ok(await api('POST', `/equipment/${item.id}/controls`, { token: parc, form: controlForm(fields, file) }), 201);
    const first = await add({ performedAt: day(-20), nextControlAt: day(200) }, pdf());
    const [c1] = first.controls;
    assert.equal(first.nextControlAt.slice(0, 10), day(200));
    const second = await add({ performedAt: day(-5), nextControlAt: day(350) }, pdf());
    const [c2] = second.controls;
    assert.equal(second.controls.length, 2);
    const fileId = c2.file.id;

    // Droits
    for (const token of [exploitation, rh, compta, martin]) assert.equal((await api('DELETE', url(c2.id), { token })).status, 403);
    assert.equal((await api('DELETE', url(c2.id))).status, 401);
    // Seul le dernier : l'avant-dernier est refusé, un contrôle inconnu ou d'un autre matériel aussi
    assert.equal((await api('DELETE', url(c1.id), { token: parc })).status, 409);
    assert.equal((await api('DELETE', url('00000000-0000-4000-8000-000000000999'), { token: parc })).status, 404);
    assert.equal((await api('DELETE', url('pas-un-id'), { token: parc })).status, 400);
    const stranger = await create('autre matériel');
    assert.equal((await api('DELETE', `/equipment/${stranger.id}/controls/${c2.id}`, { token: parc })).status, 404);
    assert.equal((await api('GET', `/equipment/${item.id}`, { token: parc })).body.controls.length, 2, 'rien supprimé en cas de refus');

    // Le dernier : supprimé, document effacé, prochain contrôle = celui du contrôle précédent
    const afterLast = ok(await api('DELETE', url(c2.id), { token: admin }));
    assert.equal(afterLast.controls.length, 1);
    assert.equal(afterLast.controls[0].id, c1.id);
    assert.equal(afterLast.nextControlAt.slice(0, 10), day(200));
    assert.equal((await api('GET', `/files/${fileId}`, { token: parc })).status, 404, 'le document part avec le contrôle');
    assert.equal(await prisma.fileAsset.count({ where: { id: fileId } }), 0);
    const log = await trace('EquipmentControl', c2.id);
    assert.deepEqual(log.map((t) => t.action), ['CREATE', 'DELETE']);
    assert.equal(log[1].before.performedAt.slice(0, 10), day(-5));
    const equipmentLog = await trace('Equipment', item.id);
    const last = equipmentLog.at(-1);
    assert.equal(last.action, 'UPDATE');
    assert.equal(last.before.nextControlAt.slice(0, 10), day(350));
    assert.equal(last.after.nextControlAt.slice(0, 10), day(200));

    // Plus ancien contrôle : on retrouve le prochain contrôle d'avant (ici échu, donc l'alerte revient)
    const none = ok(await api('DELETE', url(c1.id), { token: parc }));
    assert.equal(none.controls.length, 0);
    assert.equal(none.nextControlAt.slice(0, 10), day(-30));
    assert.equal(none.control.status, 'OVERDUE');
    assert.equal((await alertsOf(item.id)).length, 1, 'l\'alerte de contrôle échu revient');
    assert.equal((await api('DELETE', url(c1.id), { token: parc })).status, 404, 'déjà supprimé');

    // Saisie d'historique : le plus récent par date est « le dernier », pas le dernier saisi
    const x = await add({ performedAt: day(-3), nextControlAt: day(100) });
    const y = await add({ performedAt: day(-400), nextControlAt: day(-35) });
    assert.equal((await api('DELETE', url(y.controls.find((c) => c.performedAt.startsWith(day(-400))).id), { token: parc })).status, 409);
    const gone = ok(await api('DELETE', url(x.controls.find((c) => c.performedAt.startsWith(day(-3))).id), { token: parc }));
    assert.equal(gone.controls.length, 1);
    assert.equal(gone.nextControlAt.slice(0, 10), day(-35), 'celui du contrôle précédent');
  });

  test('la démonstration : dix matériels, un contrôle échu, deux à moins de 30 jours', async () => {
    const all = ok(await api('GET', '/equipment?pageSize=200', { token: exploitation }));
    const demo = all.items.filter((i) => ['EXT-4521-A', 'EXT-3310-A', 'TPE-0007', 'EXT-OLD-1'].includes(i.serialNumber));
    assert.equal(demo.length, 4);
    const by = (serial) => demo.find((i) => i.serialNumber === serial);
    assert.equal(by('EXT-4521-A').control.status, 'OVERDUE');
    assert.equal(by('EXT-3310-A').control.status, 'SOON');
    assert.equal(by('TPE-0007').current, null, 'transpalette électrique non affecté');
    assert.equal(by('EXT-OLD-1').condition, 'OUT_OF_SERVICE');
    assert.equal(by('EXT-OLD-1').control.status, 'NONE', 'hors service : plus de contrôle');
    const sheet = ok(await api('GET', `/equipment/${by('EXT-4521-A').id}`, { token: exploitation }));
    assert.equal(sheet.history.length, 2, 'passé par un autre camion');
    assert.equal(sheet.controls.length, 1);
    assert.ok(sheet.controls[0].file, 'document de contrôle joint');
    assert.equal((await alertsOf(by('EXT-4521-A').id)).length, 1, 'alerte de contrôle échu');
    assert.equal((await alertsOf(by('EXT-OLD-1').id)).length, 0);
  });
});
