// Données personnelles : durées de conservation, effacement automatique, note RH supprimée, conducteur parti anonymisé.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { purgePersonalData, RETENTION_DEFAULTS } from '../dist/modules/privacy/retention.js';
import { addDays, today } from '../dist/common/dates.js';
import { CRITERIA } from '../dist/common/rating.js';
import { day } from './conducteur.mjs';
import { api, device, login, prisma, run, startApi, stopApi, uploads } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const tokens = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

before(async () => {
  await startApi();
  for (const name of ['admin', 'rh', 'compta', 'exploitation', 'parc']) tokens[name] = (await login(`${name}@convoi.example`)).accessToken;
});
after(async () => {
  await prisma.appSetting.deleteMany({ where: { key: 'retention' } });
  await stopApi();
});

test('durées : lues et réglées par l’administrateur seul, dans des bornes ; quatre mois au moins pour les connexions', async () => {
  for (const role of ['rh', 'compta', 'exploitation', 'parc']) {
    assert.equal((await api('GET', '/settings/retention', { token: tokens[role] })).status, 403, role);
    assert.equal((await api('PUT', '/settings/retention', { token: tokens[role], body: RETENTION_DEFAULTS })).status, 403, role);
  }
  assert.deepEqual(ok(await api('GET', '/settings/retention', { token: tokens.admin })).settings, RETENTION_DEFAULTS);
  assert.equal((await api('PUT', '/settings/retention', { token: tokens.admin, body: { ...RETENTION_DEFAULTS, connectionMonths: 3 } })).status, 400);
  assert.equal((await api('PUT', '/settings/retention', { token: tokens.admin, body: { ...RETENTION_DEFAULTS, auditMonths: 11 } })).status, 400);
  const saved = ok(await api('PUT', '/settings/retention', { token: tokens.admin, body: { ...RETENTION_DEFAULTS, connectionMonths: 6 } }));
  assert.equal(saved.settings.connectionMonths, 6);
});

test('effacement : journal, connexions, adresses IP et positions d’alertes trop anciens ; le reste ne bouge pas', async () => {
  const now = new Date();
  const ago = (days) => addDays(now, -days);
  const user = await prisma.user.findUniqueOrThrow({ where: { email: 'rh@convoi.example' } });
  const entry = (action, days) => prisma.auditLog.create({ data: { userId: user.id, action, entity: 'Test', entityId: run.toString(), ip: '203.0.113.9', createdAt: ago(days) } });
  const [ancient, oldLogin, oldUpdate, recentLogin] = [await entry('UPDATE', 1900), await entry('LOGIN', 400), await entry('UPDATE', 400), await entry('LOGIN', 100)];
  const position = { latitude: 45.7, longitude: 4.8 };
  const alert = (type, data) => prisma.alert.create({ data: { type, title: `Essai ${run}`, ...position, ...data } });
  const alerts = {
    closedLongAgo: await alert('SOS', { status: 'CLOSED', closedAt: ago(400) }),
    closedLately: await alert('SOS', { status: 'CLOSED', closedAt: ago(30) }),
    openAndOld: await alert('SOS', { createdAt: ago(500) }),
    lostLongAgo: await alert('GPS_LOST', { status: 'CLOSED', createdAt: ago(61), closedAt: ago(61) }),
    lostLately: await alert('GPS_LOST', { status: 'CLOSED', createdAt: ago(10), closedAt: ago(10) }),
  };
  try {
    const counts = await purgePersonalData(prisma, RETENTION_DEFAULTS, now);
    assert.deepEqual([counts.journal >= 1, counts.connexions >= 1, counts.adressesIp >= 1, counts.positionsSos, counts.positionsGpsCoupe], [true, true, true, 1, 1]);
    const left = await prisma.auditLog.findMany({ where: { entity: 'Test', entityId: run.toString() }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(left.map((l) => [l.id, l.ip]), [[oldUpdate.id, null], [recentLogin.id, '203.0.113.9']], `supprimées : ${ancient.id}, ${oldLogin.id}`);
    for (const [name, { id }] of Object.entries(alerts)) {
      const { latitude } = await prisma.alert.findUniqueOrThrow({ where: { id } });
      assert.equal(latitude, ['closedLongAgo', 'lostLongAgo'].includes(name) ? null : 45.7, name);
    }
    const trace = await prisma.auditLog.findFirstOrThrow({ where: { entity: 'PersonalData' }, orderBy: { createdAt: 'desc' } });
    assert.deepEqual(trace.after, counts, 'des nombres, rien de ce qui est effacé');
    assert.deepEqual(Object.values(await purgePersonalData(prisma, RETENTION_DEFAULTS, now)), [0, 0, 0, 0, 0], 'rejouée : plus rien à faire');
  } finally {
    await prisma.alert.deleteMany({ where: { id: { in: Object.values(alerts).map((a) => a.id) } } });
    await prisma.auditLog.deleteMany({ where: { entity: 'Test' } });
  }
});

describe('conducteur parti', () => {
  const email = `parti.${run}@essai.fr`;
  const secret = `Zébulon${run}`;
  let driver;
  let userId;

  before(async () => {
    driver = ok(await api('POST', '/drivers', { token: tokens.rh, body: { email, firstName: secret, lastName: `Nom${run}`, phone: '0199000099', birthDate: '1980-02-03', address: `1 rue ${secret}`, employeeNo: `Z${run}` } }), 201);
    driver = driver.driver ?? driver;
    userId = (await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } })).userId;
  });
  const anonymize = (token = tokens.admin, body = {}) => api('POST', `/drivers/${driver.id}/anonymize`, { token, body });
  const upload = (path, fields, token = tokens.rh) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append('file', new Blob([PNG], { type: 'image/png' }), `${secret}.png`);
    return api('POST', path, { token, form });
  };

  test('refusé tant qu’il n’est pas sorti, et à tout autre rôle que l’administrateur', async () => {
    for (const role of ['rh', 'compta', 'exploitation', 'parc']) assert.equal((await anonymize(tokens[role])).status, 403, role);
    assert.equal((await anonymize()).status, 409);
  });

  test('identité, documents et données RH effacés, y compris du journal et du disque ; les pièces de l’entreprise restent', async () => {
    ok(await upload(`/drivers/${driver.id}/photo`, {}), 201);
    ok(await upload(`/drivers/${driver.id}/documents`, { type: 'PERMIS_CE', number: secret, expiresAt: '2030-01-01' }), 201);
    ok(await api('POST', `/drivers/${driver.id}/notes`, { token: tokens.rh, body: { body: `Note ${secret}` } }), 201);
    ok(await api('POST', '/warnings', { token: tokens.rh, body: { driverId: driver.id, reason: `Motif ${secret}`, occurredAt: '2026-01-10' } }), 201);
    ok(await api('POST', '/messages', { token: tokens.exploitation, body: { driverIds: [driver.id], subject: secret, body: secret } }), 201);
    const marc = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    ok(await api('POST', '/messages', { token: tokens.exploitation, body: { driverIds: [driver.id, marc.id], subject: `Tous ${run}`, body: 'Bonjour à tous' } }), 201);
    const leave = await prisma.leave.create({ data: { driverId: driver.id, type: 'CONGES_PAYES', startDate: new Date('2026-02-02'), endDate: new Date('2026-02-06'), days: 5, status: 'APPROVED', comment: secret } });
    const expense = await prisma.expense.create({ data: { driverId: driver.id, category: 'PARKING', amountTtc: 12, spentAt: new Date('2026-02-03'), comment: secret, status: 'APPROVED' } });
    const onDisk = (key) => existsSync(join(uploads, key));
    const files = await prisma.fileAsset.findMany({ where: { ownerDriverId: driver.id } });
    assert.equal(files.length, 2);
    assert.ok(files.every((f) => onDisk(f.storageKey)));

    // Ce que des éléments supprimés ou modifiés avant son départ ont laissé dans le journal et dans les calculs de trajet
    const old = ok(await upload(`/drivers/${driver.id}/documents`, { type: 'AUTRE', number: secret }), 201);
    ok(await api('DELETE', `/driver-documents/${old.id}`, { token: tokens.rh }), 204);
    const month = today().toISOString().slice(0, 7);
    const scores = CRITERIA.map((criterion) => ({ criterion, score: 2, comment: `Note ${secret}` }));
    ok(await api('PUT', `/ratings/drivers/${driver.id}/${month}`, { token: tokens.rh, body: { scores } }));
    ok(await api('DELETE', `/ratings/drivers/${driver.id}/${month}`, { token: tokens.rh }));
    ok(await api('PUT', `/cost/drivers/${driver.id}`, { token: tokens.compta, body: { baseMonthlyCents: 234_567, note: secret } }));
    const code = `V${String(run).slice(-7)}`;
    const truck = ok(await api('POST', '/trucks', { token: tokens.parc, body: { code, plate: code, brand: 'DAF', model: 'XF' } }), 201);
    const assignment = ok(await api('POST', '/assignments', { token: tokens.exploitation, body: { from: day(0), to: day(3), driverId: driver.id, truckId: truck.id } }), 201);
    ok(await api('PATCH', `/assignments/${assignment.id}`, { token: tokens.exploitation, body: { to: day(4) } }));
    const joined = { id: assignment.id, driverId: driver.id, driver: { id: driver.id, user: { firstName: secret, lastName: secret } }, truckId: truck.id };
    const legacy = await prisma.auditLog.create({ data: { action: 'UPDATE', entity: 'Assignment', entityId: assignment.id, before: joined, after: joined } }); // écrit par une ancienne version
    const calculation = await prisma.costCalculation.create({ data: { driverId: driver.id, origin: 'Lyon', destination: 'Dijon', returnMode: 'VIDE', settingsYear: 2026, fuelPriceTtcMc: 1, fuelPriceNetMc: 1, totalCostCents: 100, input: {}, result: { driver: { id: driver.id, name: `${secret} Nom` }, trip: { km: 200 } } } });

    ok(await api('PATCH', `/drivers/${driver.id}`, { token: tokens.rh, body: { status: 'LEFT', stopWork: true, leftOn: today().toISOString().slice(0, 10) } }));
    const early = await anonymize();
    assert.deepEqual([early.status, early.body.code], [409, 'KEEP_LONGER']);
    assert.ok(!ok(await api('GET', '/settings/retention', { token: tokens.admin })).due.some((d) => d.id === driver.id));

    // Cinq ans plus tard : proposé dans les Paramètres, puis anonymisé sans confirmation de plus
    await prisma.driver.update({ where: { id: driver.id }, data: { leftOn: addDays(today(), -1900) } });
    assert.ok(ok(await api('GET', '/settings/retention', { token: tokens.admin })).due.some((d) => d.id === driver.id));
    ok(await anonymize());

    const seen = ok(await api('GET', `/drivers/${driver.id}`, { token: tokens.admin }));
    assert.deepEqual([seen.firstName, seen.phone, seen.address, seen.birthDate, seen.employeeNo, seen.photoId, seen.documents.length], ['Conducteur', null, null, null, null, null, 0]);
    for (const model of ['driverNote', 'warning', 'driverDocument', 'messageReceipt', 'monthlyRating', 'appointment', 'alert']) assert.equal(await prisma[model].count({ where: { driverId: driver.id } }), 0, model);
    assert.equal(await prisma.message.count({ where: { subject: secret } }), 0);
    assert.equal(await prisma.message.count({ where: { subject: `Tous ${run}` } }), 1, 'un message envoyé aussi à d’autres leur reste');
    assert.deepEqual([(await prisma.leave.findUniqueOrThrow({ where: { id: leave.id } })).comment, (await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } })).comment], [null, null]);
    assert.equal(await prisma.fileAsset.count({ where: { id: { in: files.map((f) => f.id) } } }), 0);
    assert.ok(files.every((f) => !onDisk(f.storageKey)));
    // Son nom n'est plus nulle part dans la base
    const tables = await prisma.$queryRaw`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`;
    for (const { table_name: table } of tables) {
      const [{ n }] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE $1`, `%${secret}%`);
      assert.equal(n, 0, `table ${table}`);
    }
    const trace = await prisma.auditLog.findMany({ where: { entityId: { in: [driver.id, userId] } }, orderBy: { createdAt: 'asc' } });
    assert.equal(trace[0].action, 'CREATE', 'les lignes restent : qui, quand, quelle action');
    assert.deepEqual([trace.at(-1).action, trace.at(-1).before, trace.at(-1).after], ['ANONYMIZE', null, null]);

    assert.equal(await prisma.auditLog.count({ where: { entity: 'DriverCostSheet', after: { path: ['baseMonthlyCents'], equals: 234_567 } } }), 0, 'son salaire');
    const { before: kept } = await prisma.auditLog.findUniqueOrThrow({ where: { id: legacy.id } });
    assert.deepEqual(kept, { id: assignment.id, driverId: driver.id, truckId: truck.id }, 'l’affectation reste, sans son nom');
    const { result } = await prisma.costCalculation.findUniqueOrThrow({ where: { id: calculation.id } });
    assert.deepEqual([result.driver.name.startsWith('Conducteur anonymisé'), result.trip.km], [true, 200]);

    assert.equal((await anonymize()).status, 409, 'une seule fois');
    // Plus rien ne s'ajoute à sa fiche
    const later = {
      photo: () => upload(`/drivers/${driver.id}/photo`, {}),
      document: () => upload(`/drivers/${driver.id}/documents`, { type: 'PERMIS_CE', number: 'X', expiresAt: '2030-01-01' }),
      note: () => api('POST', `/drivers/${driver.id}/notes`, { token: tokens.rh, body: { body: 'x' } }),
      avertissement: () => api('POST', '/warnings', { token: tokens.rh, body: { driverId: driver.id, reason: 'x', occurredAt: '2026-01-10' } }),
      rendezVous: () => api('POST', '/appointments', { token: tokens.rh, body: { driverIds: [driver.id], kind: 'OTHER', subject: 'x', scheduledAt: addDays(new Date(), 2).toISOString() } }),
      notation: () => api('PUT', `/ratings/drivers/${driver.id}/${month}`, { token: tokens.rh, body: { scores } }),
      fiche: () => api('PUT', `/cost/drivers/${driver.id}`, { token: tokens.compta, body: { note: 'x' } }),
      conges: () => api('POST', `/drivers/${driver.id}/leave-adjustments`, { token: tokens.rh, body: { days: 1, reason: 'x' } }),
      compte: () => api('PATCH', `/users/${userId}`, { token: tokens.admin, body: { lastName: secret } }),
      code: () => api('POST', `/drivers/${driver.id}/activation-code`, { token: tokens.rh }),
    };
    for (const [name, call] of Object.entries(later)) assert.equal((await call()).status, 409, name);
    assert.equal((await api('PATCH', `/drivers/${driver.id}`, { token: tokens.rh, body: { status: 'ACTIVE' } })).status, 409);
    assert.equal((await api('POST', '/auth/login', { body: { email, password: 'Demo1234!', device: device() } })).status, 401);
  });
});
