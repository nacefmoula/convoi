// Journal d'audit (filtres, export CSV, aucune position GPS) et notes RH (jamais visibles hors RH / administrateur).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { parisDay } from '../dist/common/dates.js';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const day = (offset = 0) => parisDay(new Date(Date.now() + offset * 86_400_000));

describe("journal d'audit", () => {
  let admin, rh, exploitation, compta, parc, driver, rhUser;
  const tag = `AuditTest${run}`; // type d'objet propre à ce test, pour isoler les lignes

  before(async () => {
    await startApi();
    const tokens = {};
    for (const name of ['admin', 'rh', 'exploitation', 'compta', 'parc']) tokens[name] = (await login(`${name}@convoi.example`)).accessToken;
    ({ admin, rh, exploitation, compta, parc } = tokens);
    driver = (await login('m.martin@convoi.example', { device: device(`audit-${run}`) })).accessToken;
    rhUser = await prisma.user.findUniqueOrThrow({ where: { email: 'rh@convoi.example' } });
    const mk = (data) => prisma.auditLog.create({ data: { entity: tag, ip: '10.0.0.1', ...data } });
    await mk({ action: 'CREATE', entityId: 'aaaa1111-0000-4000-8000-000000000001', userId: rhUser.id, after: { name: 'Alpha' } });
    await mk({ action: 'UPDATE', entityId: 'bbbb2222-0000-4000-8000-000000000002', before: { n: 1 }, after: { n: 2 } });
    // Une ancienne ligne qui contiendrait encore des positions : elles ne doivent jamais sortir de l'API
    await mk({
      action: 'UPDATE',
      entityId: 'cccc3333-0000-4000-8000-000000000003',
      after: { label: 'visible', latitude: 45.7, longitude: 4.8, nested: { speedKmh: 80, heading: 90, accuracyM: 5, keep: 'oui' }, list: [{ latitude: 1 }] },
    });
    // Cellules dangereuses pour un tableur : formule, point-virgule, guillemets
    await prisma.auditLog.create({ data: { entity: `=CMD()${run}`, action: 'CREATE', entityId: 'x;"y"', after: { note: 'a;b' } } });
  });
  after(stopApi);

  test("réservé à l'administrateur : liste, filtres et export", async () => {
    for (const path of ['/audit-logs', '/audit-logs/filters', '/audit-logs/export']) {
      assert.equal((await api('GET', path, { token: admin })).status, 200, path);
      for (const token of [rh, exploitation, compta, parc, driver]) assert.equal((await api('GET', path, { token })).status, 403, path);
      assert.equal((await api('GET', path)).status, 401, path);
    }
  });

  test('filtres : type d\'objet, opération, utilisateur, identifiant, dates', async () => {
    const list = async (query) => ok(await api('GET', `/audit-logs?${new URLSearchParams(query)}`, { token: admin }));
    assert.equal((await list({ entity: tag })).total, 3);
    assert.equal((await list({ entity: tag, action: 'UPDATE' })).total, 2);
    const mine = await list({ entity: tag, userId: rhUser.id });
    assert.equal(mine.total, 1);
    assert.equal(mine.items[0].user.email, 'rh@convoi.example');
    assert.equal((await list({ entity: tag, entityId: 'bbbb' })).total, 1, "début d'identifiant");
    assert.equal((await list({ entity: tag, from: day(), to: day() })).total, 3, 'aujourd\'hui');
    assert.equal((await list({ entity: tag, from: day(1) })).total, 0, 'à partir de demain');
    assert.equal((await list({ entity: tag, to: day(-1) })).total, 0, "jusqu'à hier");
    assert.equal((await list({ entity: tag, pageSize: '2', page: '2' })).items.length, 1, 'pagination');
    // Plus récent d'abord
    const all = (await list({ entity: tag })).items.map((row) => row.createdAt);
    assert.deepEqual(all, [...all].sort().reverse());
    // Entrées invalides
    assert.equal((await api('GET', '/audit-logs?from=2026-13-45x', { token: admin })).status, 400);
    assert.equal((await api('GET', `/audit-logs?from=${day(2)}&to=${day(1)}`, { token: admin })).status, 400);
    assert.equal((await api('GET', '/audit-logs?userId=pas-un-uuid', { token: admin })).status, 400);
    assert.equal((await api('GET', '/audit-logs?action=drop table', { token: admin })).status, 400);
  });

  test('valeurs proposées par les filtres', async () => {
    const filters = ok(await api('GET', '/audit-logs/filters', { token: admin }));
    assert.ok(filters.entities.includes(tag));
    assert.ok(filters.actions.includes('CREATE'));
    assert.ok(filters.users.some((u) => u.email === 'rh@convoi.example'));
    assert.ok(filters.users.every((u) => !('passwordHash' in u)));
  });

  test('aucune position GPS dans la liste ni dans le CSV', async () => {
    const { items } = ok(await api('GET', `/audit-logs?entity=${tag}&entityId=cccc`, { token: admin }));
    assert.equal(items.length, 1);
    const text = JSON.stringify(items[0]);
    for (const key of ['latitude', 'longitude', 'speedKmh', 'heading', 'accuracyM']) assert.ok(!text.includes(key), key);
    assert.equal(items[0].after.label, 'visible');
    assert.equal(items[0].after.nested.keep, 'oui', 'le reste est conservé');
    const csv = (await api('GET', `/audit-logs/export?entity=${tag}`, { token: admin })).body;
    assert.ok(!csv.includes('latitude') && !csv.includes('speedKmh'));
    assert.ok(csv.includes('visible'));
  });

  test('export CSV : en-têtes, filtres, protection contre les formules, trace dans le journal', async () => {
    const response = await fetch(`http://127.0.0.1:${process.env.TEST_PORT ?? '3999'}/api/audit-logs/export?entity=${tag}&action=CREATE`, { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/csv; charset=utf-8/);
    assert.match(response.headers.get('content-disposition'), /^attachment; filename="journal-audit-\d{4}-\d{2}-\d{2}\.csv"$/);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM UTF-8 : Excel affiche bien les accents');
    const csv = bytes.toString('utf8').slice(1);
    assert.ok(csv.startsWith('Date et heure;Utilisateur;E-mail;Opération;Objet;Identifiant;Adresse IP;Avant;Après\r\n'));
    const lines = csv.trimEnd().split('\r\n');
    assert.equal(lines.length, 2, 'un en-tête et une seule ligne (CREATE de ce type)');
    assert.match(lines[1], /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2};Julie Moreau;rh@convoi\.example;CREATE;/);

    // Une cellule qui commence par « = » ne doit pas être prise pour une formule ; point-virgule et guillemets sont protégés
    const danger = (await api('GET', `/audit-logs/export?entity=${encodeURIComponent(`=CMD()${run}`)}`, { token: admin })).body;
    assert.ok(danger.includes(`;'=CMD()${run};"x;""y""";`), danger);
    assert.ok(danger.includes('"{""note"":""a;b""}"'), danger);

    // L'export est lui-même écrit dans le journal
    const exported = ok(await api('GET', '/audit-logs?action=EXPORT&entity=AuditLog', { token: admin }));
    assert.ok(exported.total >= 2);
    const mine = exported.items.find((row) => row.after.filtres.entity === tag);
    assert.equal(mine.after.lignes, 1);
    assert.equal(mine.user.email, 'admin@convoi.example');
  });
});

describe('notes RH sur un conducteur', () => {
  let admin, rh, exploitation, compta, parc, driverId, driverToken;
  const secret = `Entretien confidentiel ${run}`;

  before(async () => {
    await startApi();
    const tokens = {};
    for (const name of ['admin', 'rh', 'exploitation', 'compta', 'parc']) tokens[name] = (await login(`${name}@convoi.example`)).accessToken;
    ({ admin, rh, exploitation, compta, parc } = tokens);
    const email = `note.${run}@convoi.example`;
    const { activationCode, driver } = ok(await api('POST', '/drivers', { token: rh, body: { email, firstName: 'Nora', lastName: 'Note' } }), 201);
    await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } });
    driverId = driver.id;
    driverToken = (await login(email, { device: device(`note-${run}`) })).accessToken;
  });
  after(stopApi);

  let note;

  test('la RH et l\'administrateur écrivent et lisent les notes (texte nettoyé, auteur affiché)', async () => {
    note = ok(await api('POST', `/drivers/${driverId}/notes`, { token: rh, body: { body: `  ${secret}  ` } }), 201);
    assert.equal(note.body, secret, 'espaces retirés');
    assert.equal(note.author.lastName, 'Moreau');
    assert.ok(!('passwordHash' in note.author));
    const adminNote = ok(await api('POST', `/drivers/${driverId}/notes`, { token: admin, body: { body: 'Note de l\'administrateur' } }), 201);
    const list = ok(await api('GET', `/drivers/${driverId}/notes`, { token: admin }));
    assert.deepEqual(list.map((n) => n.id), [adminNote.id, note.id], 'plus récente d\'abord');
    assert.equal(ok(await api('GET', `/drivers/${driverId}/notes`, { token: rh })).length, 2);
  });

  test('403 pour le conducteur et pour les autres rôles, sur chaque route', async () => {
    const routes = [
      ['GET', `/drivers/${driverId}/notes`, undefined],
      ['POST', `/drivers/${driverId}/notes`, { body: 'x' }],
      ['PATCH', `/driver-notes/${note.id}`, { body: 'x' }],
      ['DELETE', `/driver-notes/${note.id}`, undefined],
    ];
    for (const [method, path, body] of routes) {
      for (const [who, token] of [['conducteur', driverToken], ['exploitation', exploitation], ['parc', parc], ['compta', compta]]) {
        assert.equal((await api(method, path, { token, body })).status, 403, `${who} ${method} ${path}`);
      }
      assert.equal((await api(method, path, { body })).status, 401);
    }
    assert.equal(ok(await api('GET', `/drivers/${driverId}/notes`, { token: rh })).length, 2, 'rien n\'a changé');
  });

  test('le texte d\'une note ne sort par aucune autre route (fiche, profil du conducteur, liste)', async () => {
    const reads = [
      await api('GET', `/drivers/${driverId}`, { token: exploitation }),
      await api('GET', `/drivers/${driverId}`, { token: rh }),
      await api('GET', '/drivers?pageSize=200', { token: rh }),
      await api('GET', '/me/profile', { token: driverToken }),
    ];
    for (const read of reads) {
      assert.equal(read.status, 200);
      assert.ok(!JSON.stringify(read.body).includes(secret));
      assert.ok(!JSON.stringify(read.body).toLowerCase().includes('notes'), 'aucune clé « notes »');
    }
  });

  test('modification, suppression, validation et traces dans le journal', async () => {
    assert.equal((await api('POST', `/drivers/${driverId}/notes`, { token: rh, body: { body: '   ' } })).status, 400);
    assert.equal((await api('POST', `/drivers/${driverId}/notes`, { token: rh, body: { body: 'x'.repeat(4001) } })).status, 400);
    assert.equal((await api('POST', `/drivers/${driverId}/notes`, { token: rh, body: {} })).status, 400);
    assert.equal((await api('POST', '/drivers/00000000-0000-4000-8000-00000000dead/notes', { token: rh, body: { body: 'x' } })).status, 404);
    assert.equal((await api('PATCH', '/driver-notes/00000000-0000-4000-8000-00000000dead', { token: rh, body: { body: 'x' } })).status, 404);
    assert.equal((await api('GET', '/drivers/pas-un-uuid/notes', { token: rh })).status, 400);

    const edited = ok(await api('PATCH', `/driver-notes/${note.id}`, { token: rh, body: { body: 'Corrigée' } }));
    assert.equal(edited.body, 'Corrigée');
    const [, change] = await prisma.auditLog.findMany({ where: { entity: 'DriverNote', entityId: note.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual([change.before.body, change.after.body], [secret, 'Corrigée'], 'tant que la note existe, ses versions se comparent');
    ok(await api('DELETE', `/driver-notes/${note.id}`, { token: rh }), 200);
    assert.equal((await api('DELETE', `/driver-notes/${note.id}`, { token: rh })).status, 404);
    assert.equal(ok(await api('GET', `/drivers/${driverId}/notes`, { token: rh })).length, 1);

    const trace = await prisma.auditLog.findMany({ where: { entity: 'DriverNote', entityId: note.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(trace.map((t) => t.action), ['CREATE', 'UPDATE', 'DELETE']);
    // Supprimer une note RH efface aussi son texte du journal : il y reste qui, quand, et sur quel conducteur
    assert.ok(!JSON.stringify(trace).includes(secret) && !JSON.stringify(trace).includes('Corrigée'));
    assert.ok(trace.every((t) => t.before.driverId === driverId && t.after === null && t.userId));
  });
});
