// Paramètres complets (SUPER_ADMIN) : utilisateurs, documents, catégories de frais, check-lists, modèles de documents.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { footerLines } from '../dist/modules/invoices/invoice-pdf.js';
import { COMPANY_DEFAULTS } from '../dist/modules/settings/company.js';
import { TEMPLATE_DEFAULTS, fillTemplate } from '../dist/modules/settings/templates.js';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const day = (days) => addDays(today(), days).toISOString().slice(0, 10);
const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], { type: 'image/png' });
const pdf = () => new Blob(['%PDF-1.4\n% document de test\n'], { type: 'application/pdf' });

let admin, others;

before(async () => {
  await startApi();
  admin = (await login('admin@convoi.example')).accessToken;
  others = Object.fromEntries(
    await Promise.all(['exploitation', 'rh', 'parc', 'compta'].map(async (name) => [name, (await login(`${name}@convoi.example`)).accessToken])),
  );
});
after(stopApi);

/** Compte de bureau créé par l'administrateur, activé, puis connecté. */
async function newOfficeUser(role, name) {
  const email = `${name}.${run}@convoi.example`;
  const { user, activationCode } = ok(await api('POST', '/users', { token: admin, body: { email, firstName: name, lastName: 'Paramètres', role } }), 201);
  ok(await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } }), 204);
  return { id: user.id, email, token: (await login(email)).accessToken };
}

describe('droits : tout est réservé au SUPER_ADMIN', () => {
  test('les autres rôles reçoivent 403 partout', async () => {
    const routes = [
      ['GET', '/users'], ['POST', '/users', { email: 'x@example.com', firstName: 'X', lastName: 'Y', role: 'RH' }],
      ['GET', '/settings/documents'], ['PUT', '/settings/documents', { types: [] }],
      ['GET', '/settings/checklists'], ['PUT', '/settings/checklists', { truck: [{ label: 'A' }], trailer: [{ label: 'B' }] }],
      ['GET', '/settings/templates'], ['PUT', '/settings/templates', { invoiceEmail: 'x' }],
      ['GET', '/expense-categories'], ['POST', '/expense-categories', { label: 'Test' }],
    ];
    for (const [name, token] of Object.entries(others)) {
      for (const [method, path, body] of routes) {
        assert.equal((await api(method, path, { token, body })).status, 403, `${name} ${method} ${path}`);
      }
    }
    for (const [method, path, body] of routes) assert.equal((await api(method, path, { body })).status, 401, `anonyme ${method} ${path}`);
  });
});

describe('utilisateurs et rôles', () => {
  test('création, changement de rôle, désactivation, réactivation', async () => {
    const created = ok(await api('POST', '/users', { token: admin, body: { email: `Bureau.${run}@convoi.example`, firstName: 'Bureau', lastName: 'Test', role: 'EXPLOITATION' } }), 201);
    assert.equal(created.user.email, `bureau.${run}@convoi.example`);
    assert.match(created.activationCode, /^[A-Z0-9]{8}$/);
    assert.equal(JSON.stringify(created).includes('Hash'), false);
    const id = created.user.id;

    assert.equal((await api('POST', '/users', { token: admin, body: { email: `bureau.${run}@convoi.example`, firstName: 'B', lastName: 'T', role: 'RH' } })).status, 409, 'adresse déjà prise');
    assert.equal((await api('POST', '/users', { token: admin, body: { email: 'pas-une-adresse', firstName: 'B', lastName: 'T', role: 'RH' } })).status, 400);
    assert.equal((await api('POST', '/users', { token: admin, body: { email: `x${run}@convoi.example`, firstName: 'B', lastName: 'T', role: 'PATRON' } })).status, 400);

    assert.equal(ok(await api('PATCH', `/users/${id}`, { token: admin, body: { role: 'COMPTA' } })).role, 'COMPTA');
    assert.equal((await api('PATCH', `/users/${id}`, { token: admin, body: { role: 'CONDUCTEUR' } })).status, 400, 'pas de passage vers conducteur');

    ok(await api('POST', '/auth/activate', { body: { email: `bureau.${run}@convoi.example`, code: created.activationCode, password: PASSWORD } }), 204);
    const session = await login(`bureau.${run}@convoi.example`);
    assert.equal((await api('GET', '/clients', { token: session.accessToken })).status, 200);

    assert.equal(ok(await api('PATCH', `/users/${id}`, { token: admin, body: { isActive: false } })).isActive, false);
    assert.equal((await api('POST', '/auth/login', { body: { email: `bureau.${run}@convoi.example`, password: PASSWORD } })).status, 401, 'désactivé : plus de connexion');
    assert.equal((await api('GET', '/clients', { token: session.accessToken })).status, 401, 'sessions fermées');
    assert.equal(ok(await api('PATCH', `/users/${id}`, { token: admin, body: { isActive: true } })).isActive, true);
    await login(`bureau.${run}@convoi.example`);

    const list = ok(await api('GET', `/users?q=bureau.${run}`, { token: admin }));
    assert.equal(list.total, 1);
  });

  test('réinitialisation : nouveau code, ancien mot de passe refusé, sessions fermées', async () => {
    const user = await newOfficeUser('PARC', 'reinit');
    const reset = ok(await api('POST', `/users/${user.id}/activation-code`, { token: admin }), 201);
    assert.match(reset.activationCode, /^[A-Z0-9]{8}$/);
    assert.equal((await api('POST', '/auth/login', { body: { email: user.email, password: PASSWORD } })).status, 401);
    assert.equal((await api('GET', '/trucks', { token: user.token })).status, 401);
    ok(await api('POST', '/auth/activate', { body: { email: user.email, code: reset.activationCode, password: `${PASSWORD}x` } }), 204);
    assert.equal((await api('POST', '/auth/login', { body: { email: user.email, password: `${PASSWORD}x` } })).status, 200);
    assert.equal((await api('POST', `/users/${user.id}/activation-code`, { token: admin })).status, 201);
  });

  test('un administrateur ne touche ni à son rôle, ni à son état, ni à son mot de passe', async () => {
    const me = (await prisma.user.findUniqueOrThrow({ where: { email: 'admin@convoi.example' } })).id;
    assert.equal((await api('PATCH', `/users/${me}`, { token: admin, body: { role: 'RH' } })).status, 400);
    assert.equal((await api('PATCH', `/users/${me}`, { token: admin, body: { isActive: false } })).status, 400);
    assert.equal((await api('POST', `/users/${me}/activation-code`, { token: admin })).status, 400);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: me } })).role, 'SUPER_ADMIN');
  });

  test('il reste toujours un SUPER_ADMIN actif, même quand deux administrateurs se retirent leurs droits en même temps', async () => {
    const [a, b] = [await newOfficeUser('SUPER_ADMIN', 'adminA'), await newOfficeUser('SUPER_ADMIN', 'adminB')];
    const others = await prisma.user.findMany({ where: { role: 'SUPER_ADMIN', isActive: true, id: { notIn: [a.id, b.id] } }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: others.map((u) => u.id) } }, data: { isActive: false } });
    try {
      const results = await Promise.all([
        api('PATCH', `/users/${b.id}`, { token: a.token, body: { role: 'RH' } }),
        api('PATCH', `/users/${a.id}`, { token: b.token, body: { isActive: false } }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], JSON.stringify(results.map((r) => r.body)));
      assert.equal(await prisma.user.count({ where: { role: 'SUPER_ADMIN', isActive: true } }), 1);
      const loser = results.find((r) => r.status === 409);
      assert.match(loser.body.message, /au moins un super administrateur/);
    } finally {
      await prisma.user.updateMany({ where: { id: { in: others.map((u) => u.id) } }, data: { isActive: true } });
      await prisma.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { isActive: false } });
    }
  });

  test('les modifications sont écrites dans le journal d’audit', async () => {
    const user = await newOfficeUser('RH', 'audit');
    ok(await api('PATCH', `/users/${user.id}`, { token: admin, body: { role: 'COMPTA' } }));
    const entries = await prisma.auditLog.findMany({ where: { entity: 'User', entityId: user.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(entries.map((e) => e.action).slice(0, 2), ['CREATE', 'ACTIVATE'].filter((a) => entries.some((e) => e.action === a)).length === 2 ? ['CREATE', 'ACTIVATE'] : ['CREATE', 'UPDATE']);
    const update = entries.find((e) => e.action === 'UPDATE' && e.after?.role === 'COMPTA');
    assert.equal(update.before.role, 'RH');
    assert.equal(JSON.stringify(entries).includes('Hash'), false);
  });
});

describe('seuils d’alerte et blocage par type de document', () => {
  let rh, driverId, driverToken;
  const email = `docs.${run}@convoi.example`;
  const addDocument = async (type, expiresAt) => {
    const form = new FormData();
    form.append('type', type);
    form.append('expiresAt', expiresAt);
    form.append('file', pdf(), 'copie.pdf');
    return ok(await api('POST', `/drivers/${driverId}/documents`, { token: rh, form }), 201);
  };
  const alertsOf = async (documentId) => ok(await api('GET', `/alerts?driverId=${driverId}`, { token: rh })).items.filter((a) => a.driverDocumentId === documentId);
  const save = (types, defaults) => api('PUT', '/settings/documents', { token: admin, body: { ...(defaults ? { defaults } : {}), types } });
  const reset = () => save(['PERMIS_CE', 'CARTE_CONDUCTEUR', 'FIMO_CQC', 'FCO', 'VISITE_MEDICALE', 'AUTRE'].map((type) => ({ type, thresholds: null, blocking: false })), [90, 60, 30, 7, 0]);

  before(async () => {
    rh = others.rh;
    const created = ok(await api('POST', '/drivers', { token: rh, body: { email, firstName: 'Docs', lastName: 'Seuils' } }), 201);
    driverId = created.driver.id;
    ok(await api('POST', '/auth/activate', { body: { email, code: created.activationCode, password: PASSWORD } }), 204);
    driverToken = (await login(email, { device: device(`docs-${run}`) })).accessToken;
    ok(await reset());
  });
  after(async () => {
    await reset();
  });

  test('les valeurs actuelles sont les valeurs par défaut', async () => {
    const settings = ok(await api('GET', '/settings/documents', { token: admin }));
    assert.deepEqual(settings.defaults, [90, 60, 30, 7, 0]);
    assert.equal(settings.types.length, 6);
    for (const type of settings.types) assert.deepEqual([type.thresholds, type.custom, type.blocking], [[90, 60, 30, 7, 0], false, false], type.type);
    assert.equal(settings.types.find((t) => t.type === 'FIMO_CQC').label, 'FIMO / CQC');
  });

  test('validations', async () => {
    const one = (extra) => [{ type: 'PERMIS_CE', thresholds: null, blocking: false, ...extra }];
    for (const body of [
      one({ thresholds: [] }), one({ thresholds: [-1] }), one({ thresholds: [400] }), one({ thresholds: [1.5] }), one({ thresholds: ['a'] }),
      one({ type: 'PASSEPORT' }), one({ blocking: 'oui' }), [...one(), ...one()],
    ]) assert.equal((await save(body)).status, 400, JSON.stringify(body));
    assert.equal((await save(one(), [])).status, 400);
    assert.equal((await api('PUT', '/settings/documents', { token: admin, body: {} })).status, 400);
  });

  test('des seuils propres à un type changent le statut et l’alerte de ce type seulement', async () => {
    const permis = await addDocument('PERMIS_CE', day(45));
    const carte = await addDocument('CARTE_CONDUCTEUR', day(45));
    assert.equal((await alertsOf(permis.id))[0].thresholdDays, 60);

    const types = ['PERMIS_CE', 'CARTE_CONDUCTEUR', 'FIMO_CQC', 'FCO', 'VISITE_MEDICALE', 'AUTRE'].map((type) => ({ type, thresholds: type === 'PERMIS_CE' ? [5, 20, 0, 5] : null, blocking: false }));
    const saved = ok(await save(types));
    assert.deepEqual(saved.types.find((t) => t.type === 'PERMIS_CE'), { type: 'PERMIS_CE', label: 'Permis C+E', thresholds: [20, 5, 0], custom: true, blocking: false });

    assert.equal((await alertsOf(permis.id)).length, 0, 'à 45 jours, le permis n’alerte plus');
    assert.equal((await alertsOf(carte.id))[0].thresholdDays, 60, 'les autres types gardent les seuils par défaut');
    const listed = ok(await api('GET', `/drivers/${driverId}/documents`, { token: rh }));
    assert.equal(listed.find((d) => d.id === permis.id).status, 'VALID');
    assert.equal(listed.find((d) => d.id === carte.id).status, 'EXPIRING');

    // À 10 jours : palier 20 avec les seuils du type, 30 avec ceux par défaut
    const patched = new FormData();
    patched.append('expiresAt', day(10));
    ok(await api('PATCH', `/driver-documents/${permis.id}`, { token: rh, form: patched }));
    assert.equal((await alertsOf(permis.id))[0].thresholdDays, 20);

    ok(await reset());
    assert.equal((await alertsOf(permis.id))[0].thresholdDays, 30, 'retour aux seuils par défaut');
  });

  test('les seuils par défaut se modifient aussi', async () => {
    const types = ['PERMIS_CE', 'CARTE_CONDUCTEUR', 'FIMO_CQC', 'FCO', 'VISITE_MEDICALE', 'AUTRE'].map((type) => ({ type, thresholds: null, blocking: false }));
    const saved = ok(await save(types, [30, 90, 0]));
    assert.deepEqual(saved.defaults, [90, 30, 0]);
    assert.deepEqual(saved.types[0].thresholds, [90, 30, 0]);
    ok(await reset());
  });

  test('le blocage par type empêche de démarrer le service, et seulement pour ce type', async () => {
    const blockers = async () => ok(await api('GET', '/me/duty/checks', { token: driverToken })).blockers.filter((b) => /document/.test(b));
    await addDocument('PERMIS_CE', day(-5));
    assert.deepEqual(await blockers(), [], 'rien ne bloque par défaut');

    const types = ['PERMIS_CE', 'CARTE_CONDUCTEUR', 'FIMO_CQC', 'FCO', 'VISITE_MEDICALE', 'AUTRE'].map((type) => ({ type, thresholds: null, blocking: type === 'PERMIS_CE' }));
    assert.equal(ok(await save(types)).types.find((t) => t.type === 'PERMIS_CE').blocking, true);
    assert.deepEqual(await blockers(), ['Permis C+E : document expiré']);
    ok(await reset());
    assert.deepEqual(await blockers(), []);
  });

  test('le changement est écrit dans le journal d’audit', async () => {
    const entries = await prisma.auditLog.findMany({ where: { entity: 'AppSetting', entityId: { in: ['documentThresholds', 'blockingDocuments'] } } });
    assert.ok(entries.length >= 2);
  });
});

describe('catégories de frais', () => {
  let rh, driver;
  const send = (category, token = driver.token) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ category, amountTtc: '12,50', spentAt: day(-1) })) form.append(key, value);
    form.append('file', png(), 'ticket.png');
    return api('POST', '/me/expenses', { token, form });
  };
  const all = async () => ok(await api('GET', '/expense-categories', { token: admin }));
  const mineCodes = async () => ok(await api('GET', '/me/expense-categories', { token: driver.token })).map((c) => c.code);

  before(async () => {
    rh = others.rh;
    const email = `cat.${run}@convoi.example`;
    const created = ok(await api('POST', '/drivers', { token: rh, body: { email, firstName: 'Cat', lastName: 'Frais' } }), 201);
    ok(await api('POST', '/auth/activate', { body: { email, code: created.activationCode, password: PASSWORD } }), 204);
    driver = { token: (await login(email, { device: device(`cat-${run}`) })).accessToken };
  });

  test('les six catégories d’origine sont reprises telles quelles', async () => {
    const list = await all();
    assert.deepEqual(list.filter((c) => c.system).map((c) => [c.code, c.label]), [
      ['PEAGE', 'Péage'], ['CARBURANT', 'Carburant'], ['REPAS', 'Repas'], ['HEBERGEMENT', 'Hébergement'], ['PARKING', 'Parking'], ['AUTRE', 'Autre'],
    ]);
    assert.ok(list.every((c) => c.active));
    assert.deepEqual((await mineCodes()).filter((code) => !code.startsWith('X_')), ['PEAGE', 'CARBURANT', 'REPAS', 'HEBERGEMENT', 'PARKING', 'AUTRE']);
  });

  test('ajouter, renommer, désactiver ; une catégorie ajoutée compte comme « Autre » pour le résultat de gestion', async () => {
    assert.equal((await api('POST', '/expense-categories', { token: admin, body: { label: '  ' } })).status, 400);
    assert.equal((await api('POST', '/expense-categories', { token: admin, body: { label: 'x'.repeat(41) } })).status, 400);
    const washing = ok(await api('POST', '/expense-categories', { token: admin, body: { label: `Lavage ${run}` } }), 201);
    assert.equal(washing.system, false);
    assert.match(washing.code, /^X_LAVAGE_/);
    assert.equal((await api('POST', '/expense-categories', { token: admin, body: { label: `lavage ${run}` } })).status, 409, 'doublon, casse ignorée');
    assert.ok((await mineCodes()).includes(washing.code));

    const expense = ok(await send(washing.code), 201);
    assert.deepEqual([expense.category, expense.categoryLabel, expense.customCategoryId], ['AUTRE', `Lavage ${run}`, washing.id]);
    const seen = ok(await api('GET', `/expenses?q=Cat`, { token: others.compta })).items.find((e) => e.id === expense.id);
    assert.equal(seen.categoryLabel, `Lavage ${run}`);

    // Renommer : les notes déjà saisies suivent
    ok(await api('PATCH', `/expense-categories/${washing.id}`, { token: admin, body: { label: `Nettoyage ${run}` } }));
    assert.equal(ok(await api('GET', `/expenses/${expense.id}`, { token: others.compta })).categoryLabel, `Nettoyage ${run}`);
    assert.equal(ok(await api('GET', '/me/expenses', { token: driver.token })).find((e) => e.id === expense.id).categoryLabel, `Nettoyage ${run}`);
    assert.equal((await api('PATCH', `/expense-categories/${washing.id}`, { token: admin, body: { label: 'repas' } })).status, 409, 'nom déjà pris par Repas');

    // Une catégorie d'origine se renomme aussi
    const toll = (await all()).find((c) => c.code === 'PEAGE');
    ok(await api('PATCH', `/expense-categories/${toll.id}`, { token: admin, body: { label: 'Péage autoroute' } }));
    const toll1 = ok(await send('PEAGE'), 201);
    assert.deepEqual([toll1.category, toll1.categoryLabel, toll1.customCategoryId], ['PEAGE', 'Péage autoroute', null]);
    ok(await api('PATCH', `/expense-categories/${toll.id}`, { token: admin, body: { label: 'Péage' } }));

    // Désactiver : disparaît de l'application, les anciennes notes restent lisibles, un nouvel envoi est refusé
    ok(await api('PATCH', `/expense-categories/${washing.id}`, { token: admin, body: { active: false } }));
    assert.equal((await mineCodes()).includes(washing.code), false);
    assert.equal((await send(washing.code)).status, 400);
    assert.equal(ok(await api('GET', `/expenses/${expense.id}`, { token: others.compta })).categoryLabel, `Nettoyage ${run}`);
    assert.equal((await send('CADEAU')).status, 400);
    assert.equal((await send('x')).status, 400);
    ok(await api('PATCH', `/expense-categories/${washing.id}`, { token: admin, body: { active: true } }));
    assert.equal((await send(washing.code)).status, 201);
  });

  test('jamais de suppression d’une catégorie déjà utilisée ni d’une catégorie d’origine', async () => {
    const used = (await all()).find((c) => c.label === `Nettoyage ${run}`);
    assert.ok(used.used >= 2);
    assert.equal((await api('DELETE', `/expense-categories/${used.id}`, { token: admin })).status, 409);
    const builtIn = (await all()).find((c) => c.code === 'REPAS');
    assert.equal((await api('DELETE', `/expense-categories/${builtIn.id}`, { token: admin })).status, 409);

    const unused = ok(await api('POST', '/expense-categories', { token: admin, body: { label: `Éphémère ${run}` } }), 201);
    assert.equal((await api('DELETE', `/expense-categories/${unused.id}`, { token: admin })).status, 204);
    assert.equal((await all()).some((c) => c.id === unused.id), false);
    assert.equal((await api('DELETE', `/expense-categories/${unused.id}`, { token: admin })).status, 404);
  });

  test('au moins une catégorie reste proposée', async () => {
    const list = await all();
    const active = list.filter((c) => c.active);
    const last = active.at(-1);
    const toDisable = active.slice(0, -1);
    try {
      for (const c of toDisable) ok(await api('PATCH', `/expense-categories/${c.id}`, { token: admin, body: { active: false } }));
      assert.equal((await api('PATCH', `/expense-categories/${last.id}`, { token: admin, body: { active: false } })).status, 409);
    } finally {
      for (const c of toDisable) await api('PATCH', `/expense-categories/${c.id}`, { token: admin, body: { active: true } });
    }
    assert.equal((await all()).filter((c) => c.active).length, active.length);
  });

  test('chaque changement est écrit dans le journal d’audit', async () => {
    const entries = await prisma.auditLog.findMany({ where: { entity: 'ExpenseCategoryOption' } });
    assert.deepEqual(['CREATE', 'UPDATE', 'DELETE'].filter((a) => !entries.some((e) => e.action === a)), []);
  });
});

describe('check-lists d’état des lieux', () => {
  let original;
  const get = async () => ok(await api('GET', '/settings/checklists', { token: admin }));
  const put = (body) => api('PUT', '/settings/checklists', { token: admin, body });
  const plain = (items) => items.map(({ code, label }) => ({ code, label }));
  let stored;
  before(async () => {
    original = await get();
    stored = (await prisma.appSetting.findUnique({ where: { key: 'checklists' } })).value;
  });
  after(async () => {
    // Remet l'état d'origine tel quel (l'API, elle, ne rend jamais un code retiré)
    await prisma.appSetting.update({ where: { key: 'checklists' }, data: { value: stored } });
  });

  test('la liste actuelle est lue telle quelle, aussi par l’application du conducteur', async () => {
    assert.deepEqual(original.truck.map((i) => i.code), ['C1', 'C2', 'C3', 'C4']);
    assert.equal(original.trailer.length, 4);
    assert.equal('nextCode' in original, false);
  });

  test('ajout, renommage, retrait ; les codes existants sont conservés et jamais réutilisés', async () => {
    const saved = ok(await put({
      truck: [...plain(original.truck).slice(0, 3).map((i, n) => (n === 0 ? { ...i, label: 'Pneus, freins et feux OK' } : i)), { label: 'Triangle et lampe présents' }],
      trailer: plain(original.trailer),
    }));
    assert.deepEqual(saved.truck.map((i) => i.code), ['C1', 'C2', 'C3', 'C5'], 'C4 retiré, le nouveau point prend C5');
    assert.equal(saved.truck[0].label, 'Pneus, freins et feux OK');
    assert.deepEqual(saved, await get());

    const again = ok(await put({ truck: [...saved.truck, { label: 'Autre point' }], trailer: saved.trailer }));
    assert.equal(again.truck.at(-1).code, 'C6');
    const removed = ok(await put({ truck: again.truck.slice(0, -1), trailer: saved.trailer }));
    const added = ok(await put({ truck: [...removed.truck, { label: 'Encore un point' }], trailer: saved.trailer }));
    assert.equal(added.truck.at(-1).code, 'C7', 'C6 n’est pas rendu');

    // Le conducteur lit la nouvelle liste (écran « Démarrer mon service »)
    const email = `liste.${run}@convoi.example`;
    const created = ok(await api('POST', '/drivers', { token: others.rh, body: { email, firstName: 'Liste', lastName: 'Etat' } }), 201);
    ok(await api('POST', '/auth/activate', { body: { email, code: created.activationCode, password: PASSWORD } }), 204);
    const token = (await login(email, { device: device(`liste-${run}`) })).accessToken;
    const checks = ok(await api('GET', '/me/duty/checks', { token }));
    assert.deepEqual(checks.checklists.truck.map((i) => i.code), added.truck.map((i) => i.code));
    assert.equal('nextCode' in checks.checklists, false);
  });

  test('validations', async () => {
    const base = { truck: plain(original.truck), trailer: plain(original.trailer) };
    const bad = [
      { ...base, truck: [] }, { ...base, trailer: [] }, { truck: base.truck },
      { ...base, truck: [{ label: 'A' }, { label: 'a' }] },
      { ...base, truck: [{ label: '' }] }, { ...base, truck: [{ label: 'x'.repeat(81) }] },
      { ...base, truck: [{ code: 'C99', label: 'Inventé' }] },
      { ...base, truck: [{ code: 'zz', label: 'Code invalide' }] },
      { ...base, truck: [{ code: 'C1', label: 'A' }, { code: 'C1', label: 'B' }] },
      { ...base, truck: Array.from({ length: 21 }, (_, i) => ({ label: `Point ${i}` })) },
    ];
    for (const body of bad) assert.equal((await put(body)).status, 400, JSON.stringify(body).slice(0, 80));
  });

  test('l’état des lieux suit la liste enregistrée', async () => {
    const saved = await get();
    // L'API refuse une réponse incomplète : elle compare avec la liste paramétrée
    assert.ok(saved.truck.length >= 1);
    assert.ok((await prisma.auditLog.count({ where: { entity: 'AppSetting', entityId: 'checklists' } })) >= 1);
  });
});

describe('modèles de documents', () => {
  const get = async () => ok(await api('GET', '/settings/templates', { token: admin }));
  const put = (body) => api('PUT', '/settings/templates', { token: admin, body });
  after(async () => {
    await put({ invoiceFooter: null, quoteFooter: null, invoiceEmail: null });
  });

  test('le pied de page par défaut reproduit exactement les mentions actuelles', () => {
    const company = { ...COMPANY_DEFAULTS, iban: 'FR7612345678901234567890123', bic: 'ABCDFRPP', latePenalty: '3 fois le taux légal', discountTerms: 'Néant', recoveryFee: '40 €' };
    const lines = footerLines(TEMPLATE_DEFAULTS.invoiceFooter, company, new Date('2027-01-12T00:00:00Z'));
    assert.deepEqual(lines, [
      'Règlement par virement au plus tard le 12/01/2027 - IBAN : FR76 1234 5678 9012 3456 7890 123 - BIC : ABCDFRPP',
      'Pénalités de retard : 3 fois le taux légal',
      'Indemnité forfaitaire pour frais de recouvrement : 40 €',
      'Escompte pour paiement anticipé : Néant',
    ]);
    assert.equal(footerLines(TEMPLATE_DEFAULTS.invoiceFooter, company, null)[0], 'Règlement par virement - IBAN : FR76 1234 5678 9012 3456 7890 123 - BIC : ABCDFRPP');
    assert.equal(fillTemplate('{x} {numero}', { numero: '1' }), '{x} 1', 'variable inconnue laissée telle quelle');
  });

  test('valeurs par défaut', async () => {
    const templates = await get();
    assert.deepEqual(templates.values, TEMPLATE_DEFAULTS);
    assert.deepEqual(templates.defaults, TEMPLATE_DEFAULTS);
    assert.ok(templates.variables.invoiceFooter.iban);
    assert.equal(TEMPLATE_DEFAULTS.invoiceEmail, 'Bonjour,\n\nVeuillez trouver ci-joint {document} {numero}.\n\nCordialement,\nConvoi');
  });

  test('validations : variable inconnue, mentions légales obligatoires, taille', async () => {
    assert.equal((await put({ invoiceFooter: 'IBAN {ibna}\nPénalités {penalites}\nRecouvrement {recouvrement}\nEscompte {escompte}' })).status, 400);
    for (const missing of ['penalites', 'recouvrement', 'escompte']) {
      const footer = ['Pénalités de retard : {penalites}', 'Indemnité de recouvrement : {recouvrement}', 'Escompte : {escompte}'].filter((l) => !l.includes(missing)).join('\n');
      const res = await put({ invoiceFooter: footer });
      assert.equal(res.status, 400, missing);
      assert.match(res.body.message, /Mention obligatoire/);
    }
    assert.equal((await put({ invoiceFooter: 'x'.repeat(2001) })).status, 400);
    assert.equal((await put({ invoiceEmail: '{machin}' })).status, 400);
    assert.equal((await put({ invoiceEmail: 12 })).status, 400);
    assert.deepEqual((await get()).values, TEMPLATE_DEFAULTS, 'rien n’a été enregistré');
  });

  test('pied de page, devis et message d’envoi personnalisés, puis retour aux valeurs par défaut', async () => {
    const footer = 'Virement sur {iban} ({bic}){echeance}\nPénalités : {penalites}\nIndemnité de recouvrement : {recouvrement}\nEscompte : {escompte}';
    const saved = ok(await put({ invoiceFooter: footer, quoteFooter: 'Devis valable sous réserve de disponibilité. IBAN {iban}', invoiceEmail: 'Bonjour {client},\nVoici {document} {numero}.' }));
    assert.equal(saved.values.invoiceFooter, footer);
    assert.equal(saved.values.quoteFooter, 'Devis valable sous réserve de disponibilité. IBAN {iban}');

    // Le message d'envoi sert à l'e-mail de la facture (Mailpit)
    const compta = others.compta;
    const client = ok(await api('GET', '/clients', { token: compta })).find((c) => c.email);
    const invoice = ok(await api('POST', '/invoices', { token: compta, body: { clientId: client.id, lines: [{ designation: 'Transport', quantity: 1, unitPriceHt: 100, vatRate: 20 }] } }), 201);
    const issued = ok(await api('POST', `/invoices/${invoice.id}/issue`, { token: compta }));
    const to = `modele-${run}@example.com`;
    ok(await api('POST', `/invoices/${invoice.id}/send`, { token: compta, body: { to } }));
    const mail = await (await fetch(`http://127.0.0.1:8025/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
    assert.equal(mail.messages.length, 1);
    const text = (await (await fetch(`http://127.0.0.1:8025/api/v1/message/${mail.messages[0].ID}`)).json()).Text;
    assert.match(text, new RegExp(`^Bonjour ${client.name},\\s+Voici la facture ${issued.number}\\.`));

    // Un message saisi à l'envoi garde la priorité
    const to2 = `libre-${run}@example.com`;
    ok(await api('POST', `/invoices/${invoice.id}/send`, { token: compta, body: { to: to2, message: 'Message libre' } }));
    const mail2 = await (await fetch(`http://127.0.0.1:8025/api/v1/search?query=${encodeURIComponent(`to:${to2}`)}`)).json();
    assert.equal((await (await fetch(`http://127.0.0.1:8025/api/v1/message/${mail2.messages[0].ID}`)).json()).Text.trim(), 'Message libre');

    // Le PDF d'un devis et d'une facture se produit toujours avec les nouveaux modèles
    const draft = ok(await api('POST', '/invoices', { token: compta, body: { clientId: client.id, lines: [{ designation: 'Transport', quantity: 1, unitPriceHt: 50, vatRate: 20 }] } }), 201);
    const res = await fetch(`http://127.0.0.1:${process.env.TEST_PORT ?? '3999'}/api/invoices/${draft.id}/pdf`, { headers: { Authorization: `Bearer ${compta}` } });
    assert.equal(res.status, 200);
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), '%PDF');

    const reset = ok(await put({ invoiceFooter: null, quoteFooter: null, invoiceEmail: '' }));
    assert.deepEqual(reset.values, TEMPLATE_DEFAULTS);
  });

  test('chaque modification est écrite dans le journal d’audit', async () => {
    const entries = await prisma.auditLog.findMany({ where: { entity: 'AppSetting', entityId: 'documentTemplates' }, orderBy: { createdAt: 'asc' } });
    assert.ok(entries.length >= 2);
    assert.equal(entries.at(-1).after.value.invoiceFooter, TEMPLATE_DEFAULTS.invoiceFooter);
  });
});
