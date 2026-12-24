// Deux gestes au même instant, envois en retard ou en double, saisies impossibles : une seule issue, et une réponse claire.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { LYON, day, form, newDriver, officeTokens, ok } from './conducteur.mjs';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

let tokens;
before(async () => {
  await startApi();
  tokens = await officeTokens('admin', 'exploitation', 'rh', 'parc');
});
after(stopApi);
const statuses = (answers) => answers.map((a) => a.status).sort((a, b) => a - b);
const inHours = (n) => new Date(Date.now() + n * 3_600_000).toISOString();

test('rendez-vous reporté et annulé, avertissement envoyé deux fois, SOS clos et pris en charge : le premier geste compte', async () => {
  const ines = await newDriver(tokens, 'ines', { truck: false });
  for (let i = 0; i < 8; i++) {
    const [{ id }] = ok(await api('POST', '/appointments', { token: tokens.rh, body: { driverIds: [ines.id], kind: 'OTHER', subject: 'Essai', scheduledAt: inHours(24) } }));
    const [later, never] = await Promise.all([
      api('POST', `/appointments/${id}/postpone`, { token: tokens.rh, body: { scheduledAt: inHours(48) } }),
      api('POST', `/appointments/${id}/cancel`, { token: tokens.rh, body: {} }),
    ]);
    const { status, postponedTo } = await prisma.appointment.findUniqueOrThrow({ where: { id }, include: { postponedTo: true } });
    assert.equal(statuses([later, never])[1], 409);
    assert.deepEqual([status, postponedTo !== null], later.status < 300 ? ['POSTPONED', true] : ['CANCELLED', false]);

    const warning = ok(await api('POST', '/warnings', { token: tokens.rh, body: { driverId: ines.id, reason: `Essai ${i}`, occurredAt: day(-1) } }));
    const sent = await Promise.all([1, 2].map(() => api('POST', `/warnings/${warning.id}/send`, { token: tokens.rh })));
    assert.equal(statuses(sent)[1], 409);

    const sos = ok(await api('POST', '/me/sos', { token: ines.token, body: { nature: 'PANNE' } }));
    const [closed, taken] = await Promise.all([
      api('POST', `/alerts/${sos.id}/close`, { token: tokens.exploitation, body: { note: 'Réglé' } }),
      api('POST', `/alerts/${sos.id}/take`, { token: tokens.exploitation, body: {} }),
    ]);
    ok(closed);
    ok(taken, 200, 201, 204, 400);
    assert.equal((await prisma.alert.findUniqueOrThrow({ where: { id: sos.id } })).status, 'CLOSED');
  }
});

test('documents, photos et connexions envoyés ensemble : un seul document en cours, aucune erreur', async () => {
  const omar = await newDriver(tokens, 'omar', { truck: false });
  const together = (n, call) => Promise.all(Array.from({ length: n }, call));
  const documents = await together(5, () => api('POST', `/drivers/${omar.id}/documents`, { token: tokens.rh, form: form({ type: 'PERMIS_CE', number: 'A1', expiresAt: '2030-01-01' }) }));
  assert.deepEqual(statuses(documents), [201, 201, 201, 201, 201]);
  assert.equal(await prisma.driverDocument.count({ where: { driverId: omar.id, archivedAt: null } }), 1);

  const photos = await together(4, () => api('POST', `/drivers/${omar.id}/photo`, { token: tokens.rh, form: form({}, [['file', 'été.png']]) }));
  assert.deepEqual(statuses(photos), [201, 201, 201, 201]);
  assert.equal(await prisma.fileAsset.count({ where: { ownerDriverId: omar.id } }), 1, 'les anciennes photos sont effacées');

  for (const id of [`omar-${run}`, `neuf-${run}`]) {
    const logins = await together(4, () => api('POST', '/auth/login', { body: { email: omar.email, password: PASSWORD, device: device(id) } }));
    assert.deepEqual(statuses(logins), [200, 200, 200, 200], id);
  }
});

test('noms de fichiers : accents gardés, nom très long avec des emojis coupé proprement', async () => {
  const lena = await newDriver(tokens, 'lena', { truck: false });
  const send = (name) => api('POST', `/drivers/${lena.id}/documents`, { token: tokens.rh, form: form({ type: 'AUTRE', number: 'X' }, [['file', name]]) });
  for (const name of ['lettre été n° 4.png', `${'a'.repeat(199)}🚚🚚.png`]) {
    ok(await send(name));
    const { originalName } = await prisma.fileAsset.findFirstOrThrow({ where: { ownerDriverId: lena.id }, orderBy: { createdAt: 'desc' } });
    assert.equal(originalName, Array.from(name).slice(0, 200).join(''));
  }
});

test('position impossible : le service ne démarre pas, le SOS part avec la dernière position connue', async () => {
  const theo = await newDriver(tokens, 'theo');
  const start = (position) => api('POST', '/me/duty/start', { token: theo.token, body: position });
  const refused = await start({ latitude: 0, longitude: 0 });
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /GPS/);
  ok(await start(LYON));
  const { id } = ok(await api('POST', '/me/sos', { token: theo.token, body: { nature: 'ACCIDENT', latitude: 0, longitude: 0 } }));
  const { latitude, longitude } = await prisma.alert.findUniqueOrThrow({ where: { id } });
  assert.deepEqual({ latitude, longitude }, LYON);
});

test('positions restées dans le téléphone : acceptées après la fin du service, jamais celles relevées après elle', async () => {
  const rosa = await newDriver(tokens, 'rosa', { working: true });
  const session = await prisma.dutySession.findFirstOrThrow({ where: { driverId: rosa.id } });
  const at = (minutes) => new Date(Date.now() - minutes * 60_000);
  await prisma.dutySession.update({ where: { id: session.id }, data: { startedAt: at(120) } });
  ok(await api('POST', `/duty-sessions/${session.id}/close`, { token: tokens.exploitation }));
  await prisma.dutySession.update({ where: { id: session.id }, data: { endedAt: at(30) } });
  const send = (token, ...times) => api('POST', '/me/positions', { token, body: { positions: times.map((m) => ({ ...LYON, recordedAt: at(m).toISOString() })) } });
  assert.deepEqual(ok(await send(rosa.token, 60, 50, 10)), { received: 3, saved: 2, ignored: 1 });
  assert.equal((await send(rosa.token, 20, 5)).status, 409);
  const other = (await login(rosa.email, { device: device(`rosa-perso-${run}`) })).accessToken;
  assert.equal((await send(other, 60)).status, 409, 'seul l’appareil du service');
});

test('camion affecté : ne se retire pas ; compte d’un conducteur : ne se ferme pas à part ; motif du forçage : jamais montré au conducteur', async () => {
  const [abel, zita] = [await newDriver(tokens, 'abel'), await newDriver(tokens, 'zita', { truck: false })];
  const retire = () => api('PATCH', `/trucks/${abel.truck.id}`, { token: tokens.parc, body: { status: 'RETIRED' } });
  assert.equal((await retire()).status, 409);
  assert.equal((await api('PATCH', `/users/${abel.userId}`, { token: tokens.admin, body: { isActive: false } })).status, 409);

  ok(await api('POST', '/assignments/force', { token: tokens.exploitation, body: { from: day(0), to: day(1), driverId: zita.id, truckId: abel.truck.id, reason: 'Motif interne' } }));
  for (const path of ['/me/duty/checks', '/me/assignments/current']) {
    const text = JSON.stringify(ok(await api('GET', path, { token: zita.token })));
    assert.match(text, new RegExp(abel.truck.id));
    assert.doesNotMatch(text, /forceReason|Motif interne/, path);
  }
  const live = await prisma.assignment.findMany({ where: { truckId: abel.truck.id, status: { in: ['PLANNED', 'ACTIVE'] } } });
  for (const { id } of live) ok(await api('POST', `/assignments/${id}/end`, { token: tokens.exploitation }));
  ok(await retire());
});

test('état des lieux renvoyé après une coupure : enregistré une seule fois', async () => {
  const yann = await newDriver(tokens, 'yann');
  const { checklists } = ok(await api('GET', '/me/duty/checks', { token: yann.token }));
  const fields = { assignmentId: yann.assignment.id, target: 'truck', mileageKm: '1200', checklist: JSON.stringify(checklists.truck.map(({ code }) => ({ code, ok: true }))), requestId: randomUUID() };
  const send = () => api('POST', '/me/inspections', { token: yann.token, form: form(fields, ['front', 'rear', 'left', 'right', 'signature'].map((name) => [name, `${name}.png`])) });
  const ids = [...(await Promise.all([send(), send()])), await send()].map((answer) => ok(answer).id);
  assert.equal(new Set(ids).size, 1);
  assert.equal(await prisma.inspection.count({ where: { driverId: yann.id, mileageKm: 1200 } }), 1);
});

test('dates qui n’existent pas : refusées clairement', async () => {
  for (const path of ['/audit-logs?from=9999-99-99', '/audit-logs?to=2026-02-31', '/profitability?date=2026-13-01']) {
    assert.equal((await api('GET', path, { token: tokens.admin })).status, 400, path);
  }
});

test('camion changé en 30 secondes : un point de la fin du premier service y reste, un point juste avant le second rejoint le second', async () => {
  const driver = await newDriver(tokens, 'yvon', { working: true });
  const cut = Date.now() - 60 * 60_000;
  const first = await prisma.dutySession.findFirstOrThrow({ where: { driverId: driver.id } });
  ok(await api('POST', '/me/duty/end', { token: driver.token }));
  await prisma.dutySession.update({ where: { id: first.id }, data: { startedAt: new Date(cut - 3_600_000), endedAt: new Date(cut) } });
  ok(await api('POST', '/me/duty/start', { token: driver.token, body: LYON }));
  const second = await prisma.dutySession.findFirstOrThrow({ where: { driverId: driver.id, status: 'ACTIVE' } });
  await prisma.dutySession.update({ where: { id: second.id }, data: { startedAt: new Date(cut + 30_000) } });
  await prisma.gpsPosition.deleteMany({ where: { driverId: driver.id } });

  const positions = [-20_000, 10_000, 40_000].map((ms) => ({ ...LYON, recordedAt: new Date(cut + ms).toISOString() }));
  assert.equal(ok(await api('POST', '/me/positions', { token: driver.token, body: { positions } })).saved, 3);
  const count = (dutySessionId) => prisma.gpsPosition.count({ where: { dutySessionId } });
  assert.deepEqual([await count(first.id), await count(second.id)], [1, 2]);
});

test('positions de deux services dans le même envoi : chacune rejoint le sien, même quand un nouveau service est ouvert', async () => {
  const yann = await newDriver(tokens, 'yanis', { working: true });
  const at = (minutes) => new Date(Date.now() - minutes * 60_000);
  const send = (token, ...times) => api('POST', '/me/positions', { token, body: { positions: times.map((m) => ({ ...LYON, recordedAt: at(m).toISOString() })) } });
  const first = await prisma.dutySession.findFirstOrThrow({ where: { driverId: yann.id } });
  ok(await api('POST', '/me/duty/end', { token: yann.token }));
  await prisma.dutySession.update({ where: { id: first.id }, data: { startedAt: at(300), endedAt: at(200) } });
  ok(await api('POST', '/me/duty/start', { token: yann.token, body: LYON }));
  const second = await prisma.dutySession.findFirstOrThrow({ where: { driverId: yann.id, status: 'ACTIVE' } });
  await prisma.dutySession.update({ where: { id: second.id }, data: { startedAt: at(100) } });

  const { saved, ignored } = ok(await send(yann.token, 250, 240, 150, 50)); // 150 : entre les deux services
  assert.deepEqual([saved, ignored], [3, 1]);
  const count = (dutySessionId) => prisma.gpsPosition.count({ where: { dutySessionId, recordedAt: { lt: at(20) } } });
  assert.deepEqual([await count(first.id), await count(second.id)], [2, 1]);

  // Un autre appareil n'envoie toujours rien
  const { accessToken: other } = await login(yann.email, { device: device(`yanis-2-${run}`) });
  assert.equal((await send(other, 45)).status, 403);
  // Deux services clos : ceux du premier sont encore reçus
  ok(await api('POST', '/me/duty/end', { token: yann.token }));
  assert.equal(ok(await send(yann.token, 230)).saved, 1);
});
