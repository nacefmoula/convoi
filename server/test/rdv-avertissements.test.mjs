// Lot 3 : rendez-vous RH, avertissements et planification FCO. RH et administrateur seulement ; le conducteur ne reçoit qu'un message
// (accusé « lu et compris » par la messagerie existante) ; un avertissement envoyé n'est plus modifiable.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const inDays = (n, hour = 9) => new Date(addDays(today(), n).getTime() + hour * 3_600_000).toISOString();
const dayIso = (n) => addDays(today(), n).toISOString().slice(0, 10);

describe('RDV, avertissements et planification FCO', () => {
  let admin, rh, exploitation, parc, compta, garcia, petit, driverOf;
  const inbox = async (token) => ok(await api('GET', '/me/messages?pageSize=100', { token })).items;

  before(async () => {
    await startApi();
    const token = async (name) => (await login(`${name}@convoi.example`)).accessToken;
    [admin, rh, exploitation, parc, compta] = [await token('admin'), await token('rh'), await token('exploitation'), await token('parc'), await token('compta')];
    garcia = (await login('p.garcia@convoi.example', { device: device(`hr-g-${run}`) })).accessToken;
    petit = (await login('l.petit@convoi.example', { device: device(`hr-p-${run}`) })).accessToken;
    driverOf = async (email) => (await prisma.driver.findFirstOrThrow({ where: { user: { email } } })).id;
  });
  after(stopApi);

  test('réservé à la RH et à l\'administrateur ; jamais au conducteur', async () => {
    const id = '00000000-0000-4000-8000-000000000999';
    const calls = [
      ['GET', '/appointments'], ['GET', `/appointments/${id}`], ['POST', '/appointments', {}], ['PATCH', `/appointments/${id}`, {}],
      ['POST', `/appointments/${id}/send`], ['POST', `/appointments/${id}/complete`, {}], ['POST', `/appointments/${id}/cancel`, {}], ['POST', `/appointments/${id}/absent`, {}], ['POST', `/appointments/${id}/postpone`, {}], ['GET', '/fco-planning'],
      ['GET', '/warnings'], ['GET', `/warnings/${id}`], ['POST', '/warnings', {}], ['PATCH', `/warnings/${id}`, {}],
      ['POST', `/warnings/${id}/send`], ['POST', `/warnings/${id}/archive`],
    ];
    for (const [method, url, body] of calls) {
      for (const [who, token] of [['exploitation', exploitation], ['parc', parc], ['compta', compta], ['conducteur', garcia]]) {
        assert.equal((await api(method, url, { token, body })).status, 403, `${who} ${method} ${url}`);
      }
      assert.equal((await api(method, url, { body })).status, 401, `sans connexion ${method} ${url}`);
    }
    for (const token of [rh, admin]) {
      assert.equal((await api('GET', '/appointments', { token })).status, 200);
      assert.equal((await api('GET', '/warnings', { token })).status, 200);
      assert.equal((await api('GET', '/fco-planning', { token })).status, 200);
    }
    assert.equal((await api('DELETE', `/warnings/${id}`, { token: admin })).status, 404, 'aucune suppression d\'avertissement n\'existe');
  });

  test('rendez-vous : validation, envoi au conducteur, accusé « lu et compris », confidentiel', async () => {
    const driverId = await driverOf('p.garcia@convoi.example');
    const base = { driverIds: [driverId], kind: 'EVALUATION', subject: `Entretien annuel ${run}`, scheduledAt: inDays(10, 14), location: 'Bureau RH', notes: 'Apporter le planning.' };
    for (const bad of [{ driverIds: [] }, { driverIds: ['x'] }, { kind: 'REUNION' }, { subject: ' ' }, { scheduledAt: 'demain' }, { location: 'x'.repeat(161) }]) {
      assert.equal((await api('POST', '/appointments', { token: rh, body: { ...base, ...bad } })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await api('POST', '/appointments', { token: rh, body: { ...base, driverIds: ['00000000-0000-4000-8000-000000000999'] } })).status, 404);

    const [created] = ok(await api('POST', '/appointments', { token: rh, body: base }), 201);
    assert.equal(created.status, 'PLANNED');
    assert.equal(created.ack.state, 'NOT_SENT');
    const before = (await inbox(garcia)).length;

    // Envoi : un message que le conducteur reçoit dans l'application
    const sent = ok(await api('POST', `/appointments/${created.id}/send`, { token: rh }));
    assert.equal(sent.ack.state, 'SENT');
    assert.ok(sent.sentAt);
    const messages = await inbox(garcia);
    assert.equal(messages.length, before + 1);
    const message = messages.find((m) => m.subject === `Rendez-vous : ${base.subject}`);
    assert.ok(message, 'le rendez-vous est arrivé par la messagerie');
    assert.match(message.body, /Bonjour .*,/);
    assert.match(message.body, /Bureau RH/);
    assert.match(message.body, /Lu et compris/);
    assert.equal(message.readAt, null);

    // L'exploitation ne le voit pas dans sa messagerie ; un autre conducteur non plus
    assert.ok(!ok(await api('GET', '/messages?pageSize=200', { token: exploitation })).items.some((m) => m.id === message.id));
    assert.equal((await api('GET', `/messages/${message.id}`, { token: exploitation })).status, 404);
    assert.ok(!(await inbox(petit)).some((m) => m.id === message.id));

    // Le conducteur accuse réception : la fiche l'affiche
    ok(await api('POST', '/me/messages/received', { token: garcia, body: { ids: [message.id] } }), 204);
    assert.equal(ok(await api('GET', `/appointments/${created.id}`, { token: rh })).ack.state, 'DELIVERED');
    ok(await api('POST', `/me/messages/${message.id}/read`, { token: garcia }));
    const read = ok(await api('GET', `/appointments/${created.id}`, { token: rh }));
    assert.equal(read.ack.state, 'READ');
    assert.ok(read.ack.readAt);
    assert.equal(read.changedSinceSent, false);

    // Modifié après l'envoi : à renvoyer
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const edited = ok(await api('PATCH', `/appointments/${created.id}`, { token: rh, body: { scheduledAt: inDays(11, 15), location: '  Salle 2  ' } }));
    assert.equal(edited.location, 'Salle 2');
    assert.equal(edited.changedSinceSent, true);
    const again = ok(await api('POST', `/appointments/${created.id}/send`, { token: rh }));
    assert.equal(again.changedSinceSent, false);
    assert.equal(again.ack.state, 'SENT', 'le nouveau message n\'est pas encore lu');

    // « Effectué » ne se dit pas à l'avance : refusé avant le jour du rendez-vous
    assert.equal(created.canComplete, false);
    assert.equal((await api('POST', `/appointments/${created.id}/complete`, { token: rh, body: {} })).status, 409);
    // Le jour même (même plus tard dans la journée), c'est permis
    const soon = new Date(Date.now() + 30 * 60_000);
    await prisma.appointment.update({ where: { id: created.id }, data: { scheduledAt: soon } });
    const sameDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(soon) === new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
    assert.equal(ok(await api('GET', `/appointments/${created.id}`, { token: rh })).canComplete, sameDay);
    await prisma.appointment.update({ where: { id: created.id }, data: { scheduledAt: new Date(Date.now() - 60_000) } });

    // Terminé : plus de modification ni d'envoi
    ok(await api('POST', `/appointments/${created.id}/complete`, { token: rh, body: {} }));
    for (const [method, path, body] of [['PATCH', '', { subject: 'x' }], ['POST', '/send'], ['POST', '/cancel', {}], ['POST', '/complete', {}]]) {
      assert.equal((await api(method, `/appointments/${created.id}${path}`, { token: rh, body })).status, 409, `${method} ${path}`);
    }
    const listed = ok(await api('GET', `/appointments?driverId=${driverId}&status=DONE`, { token: admin }));
    assert.ok(listed.items.some((a) => a.id === created.id));
  });

  test('rendez-vous : un passé ne s\'envoie pas, plusieurs conducteurs d\'un coup, annulation, filtres', async () => {
    const ids = [await driverOf('p.garcia@convoi.example'), await driverOf('l.petit@convoi.example')];
    const past = { driverIds: ids, kind: 'OTHER', subject: `Passé ${run}`, scheduledAt: inDays(-3) };
    assert.equal((await api('POST', '/appointments', { token: rh, body: { ...past, send: true } })).status, 409, 'passé : pas d\'envoi');
    assert.equal(await prisma.appointment.count({ where: { subject: past.subject } }), 0, 'tout ou rien : rien n\'a été créé');
    const [logged] = ok(await api('POST', '/appointments', { token: rh, body: { ...past, driverIds: [ids[0]] } }), 201);
    assert.equal((await api('POST', `/appointments/${logged.id}/send`, { token: rh })).status, 409);

    const pair = ok(await api('POST', '/appointments', { token: admin, body: { ...past, subject: `Visite ${run}`, kind: 'MEDICAL', scheduledAt: inDays(20), send: true } }), 201);
    assert.equal(pair.length, 2, 'un rendez-vous par conducteur');
    assert.ok(pair.every((a) => a.ack.state === 'SENT'));
    assert.ok((await inbox(petit)).some((m) => m.subject === `Rendez-vous : Visite ${run}`));

    const cancelled = ok(await api('POST', `/appointments/${pair[0].id}/cancel`, { token: rh, body: { reason: '  Médecin absent ' } }));
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(cancelled.cancelReason, 'Médecin absent');
    const upcoming = ok(await api('GET', `/appointments?status=PLANNED&kind=MEDICAL&from=${dayIso(15)}&to=${dayIso(25)}&pageSize=200`, { token: rh })).items;
    assert.ok(upcoming.some((a) => a.id === pair[1].id));
    assert.ok(!upcoming.some((a) => a.id === pair[0].id));
    assert.equal((await api('GET', '/appointments?status=AUTRE', { token: rh })).status, 400);
    const trace = await prisma.auditLog.findMany({ where: { entity: 'Appointment', entityId: pair[0].id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(trace.map((t) => t.action), ['CREATE', 'SEND', 'UPDATE']);
  });

  test('rendez-vous échus : « à clôturer », puis effectué, absent ou reporté (le report crée un rendez-vous lié)', async () => {
    const driverId = await driverOf('p.garcia@convoi.example');
    const make = async (extra = {}) => ok(await api('POST', '/appointments', { token: rh, body: { driverIds: [driverId], kind: 'MEDICAL', subject: `Échu ${run}`, scheduledAt: inDays(-2), location: 'Médecine du travail', notes: 'Apporter la carte vitale.', ...extra } }), 201)[0];
    const overdue = async () => ok(await api('GET', '/appointments?when=overdue&pageSize=200', { token: rh })).items;

    const a = await make();
    assert.equal(a.status, 'PLANNED');
    assert.equal(a.overdue, true, 'date passée : à clôturer');
    assert.ok((await overdue()).some((x) => x.id === a.id));
    assert.ok(!ok(await api('GET', '/appointments?when=upcoming&pageSize=200', { token: rh })).items.some((x) => x.id === a.id));
    const future = await make({ scheduledAt: inDays(6) });
    assert.equal(future.overdue, false);
    assert.ok(ok(await api('GET', '/appointments?when=upcoming&pageSize=200', { token: rh })).items.some((x) => x.id === future.id));
    assert.ok(!(await overdue()).some((x) => x.id === future.id));
    assert.equal((await api('GET', '/appointments?when=bientot', { token: rh })).status, 400);
    assert.equal((await api('GET', '/appointments?when=overdue', { token: exploitation })).status, 403);

    // Absent : seulement une fois la date passée
    assert.equal((await api('POST', `/appointments/${future.id}/absent`, { token: rh, body: {} })).status, 409, 'pas encore eu lieu');
    const absent = ok(await api('POST', `/appointments/${a.id}/absent`, { token: rh, body: { note: '  Injoignable ' } }));
    assert.equal(absent.status, 'ABSENT');
    assert.equal(absent.overdue, false);
    assert.equal(absent.closeNote, 'Injoignable');
    assert.ok(absent.closedAt);
    assert.ok(!(await overdue()).some((x) => x.id === a.id), 'plus à clôturer');
    for (const [action, body] of [['complete', {}], ['absent', {}], ['cancel', {}], ['postpone', { scheduledAt: inDays(5) }]]) {
      assert.equal((await api('POST', `/appointments/${a.id}/${action}`, { token: rh, body })).status, 409, `déjà clos : ${action}`);
    }
    assert.equal((await api('PATCH', `/appointments/${a.id}`, { token: rh, body: { subject: 'Autre' } })).status, 409);

    // Effectué
    const b = await make();
    assert.equal(ok(await api('POST', `/appointments/${b.id}/complete`, { token: rh, body: {} })).status, 'DONE');

    // Reporté : l'ancien est clos, le nouveau est lié et reprend objet, lieu et précisions
    const c = await make();
    for (const bad of [{}, { scheduledAt: 'bientôt' }, { scheduledAt: inDays(5), location: 'x'.repeat(161) }, { scheduledAt: inDays(5), reason: 'x'.repeat(301) }]) {
      assert.equal((await api('POST', `/appointments/${c.id}/postpone`, { token: rh, body: bad })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await api('POST', `/appointments/${c.id}/postpone`, { token: rh, body: { scheduledAt: inDays(-1) } })).status, 409, 'le nouveau rendez-vous doit être à venir');
    assert.equal(await prisma.appointment.count({ where: { driverId, subject: c.subject, status: 'PLANNED', postponedFromId: c.id } }), 0);
    const next = ok(await api('POST', `/appointments/${c.id}/postpone`, { token: rh, body: { scheduledAt: inDays(8, 10), reason: '  Médecin indisponible ', send: true } }));
    assert.equal(next.status, 'PLANNED');
    assert.equal(next.overdue, false);
    assert.equal(next.postponedFrom.id, c.id);
    assert.equal(next.subject, c.subject);
    assert.equal(next.kind, 'MEDICAL');
    assert.equal(next.location, 'Médecine du travail');
    assert.equal(next.notes, 'Apporter la carte vitale.');
    assert.equal(next.ack.state, 'SENT', 'envoyé au conducteur');
    assert.ok((await inbox(garcia)).some((m) => m.id === next.messageId || m.subject === `Rendez-vous : ${c.subject}`));
    const old = ok(await api('GET', `/appointments/${c.id}`, { token: rh }));
    assert.equal(old.status, 'POSTPONED');
    assert.equal(old.closeNote, 'Médecin indisponible');
    assert.equal(old.postponedTo.id, next.id);
    assert.ok(!(await overdue()).some((x) => x.id === c.id));
    assert.equal((await api('POST', `/appointments/${c.id}/postpone`, { token: rh, body: { scheduledAt: inDays(9) } })).status, 409, 'on ne reporte pas deux fois le même');

    // Un rendez-vous à venir se reporte aussi (lieu changé), et le report se reporte à son tour
    const again = ok(await api('POST', `/appointments/${next.id}/postpone`, { token: rh, body: { scheduledAt: inDays(12), location: 'Cabinet du Dr Roux', notes: null } }));
    assert.equal(again.location, 'Cabinet du Dr Roux');
    assert.equal(again.notes, null);
    assert.equal(again.postponedFrom.id, next.id);
    const trace = await prisma.auditLog.findMany({ where: { entity: 'Appointment', entityId: c.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(trace.map((t) => t.action), ['CREATE', 'UPDATE']);
    assert.equal(trace[1].after.status, 'POSTPONED');
    assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'Appointment', entityId: next.id, action: 'CREATE' } }));
  });

  test('session FCO échue : reportée, elle garde la date de planification et reste reliée au document renouvelé', async () => {
    const driverId = await driverOf('l.petit@convoi.example');
    const session = ok(await api('POST', '/appointments', { token: rh, body: { driverIds: [driverId], kind: 'FCO', subject: `FCO ${run}`, scheduledAt: inDays(-1) } }), 201)[0];
    let row = ok(await api('GET', '/fco-planning', { token: rh })).items.find((r) => r.driver.id === driverId);
    assert.equal(row.session.id, session.id);
    assert.equal(row.session.overdue, true);
    const next = ok(await api('POST', `/appointments/${session.id}/postpone`, { token: rh, body: { scheduledAt: inDays(15) } }));
    assert.equal(new Date(next.createdAt).getTime(), new Date(session.createdAt).getTime(), 'date de planification d\'origine');
    row = ok(await api('GET', '/fco-planning', { token: rh })).items.find((r) => r.driver.id === driverId);
    assert.equal(row.session.id, next.id);
    assert.equal(row.session.overdue, false);
    assert.equal(row.session.postponedFrom.id, session.id);
    ok(await api('POST', `/appointments/${next.id}/cancel`, { token: rh, body: {} }));
  });

  test('avertissement : modifiable avant l\'envoi, figé après, archivable, jamais supprimé', async () => {
    const driverId = await driverOf('l.petit@convoi.example');
    const body = { driverId, reason: `Retard répété ${run}`, description: '  Trois retards ce mois-ci. ', occurredAt: dayIso(-2) };
    assert.equal((await api('POST', '/warnings', { token: rh, body: { ...body, occurredAt: dayIso(3) } })).status, 400, 'pas de date future');
    for (const bad of [{ reason: '' }, { driverId: 'x' }, { occurredAt: 'hier' }, { documentHandedOn: '12/03' }]) {
      assert.equal((await api('POST', '/warnings', { token: rh, body: { ...body, ...bad } })).status, 400, JSON.stringify(bad));
    }
    const warning = ok(await api('POST', '/warnings', { token: rh, body }), 201);
    assert.equal(warning.description, 'Trois retards ce mois-ci.');
    assert.equal(warning.locked, false);
    assert.equal(warning.ack.state, 'NOT_SENT');

    const fixed = ok(await api('PATCH', `/warnings/${warning.id}`, { token: rh, body: { reason: `Retards répétés ${run}`, documentHandedOn: dayIso(-1) } }));
    assert.equal(fixed.reason, `Retards répétés ${run}`);
    assert.equal(fixed.documentHandedOn.slice(0, 10), dayIso(-1));

    const sent = ok(await api('POST', `/warnings/${warning.id}/send`, { token: rh }));
    assert.equal(sent.locked, true);
    assert.equal(sent.ack.state, 'SENT');
    const message = (await inbox(petit)).find((m) => m.subject === 'Avertissement' && m.body.includes(`Retards répétés ${run}`));
    assert.ok(message, 'le conducteur reçoit l\'avertissement dans sa messagerie');
    assert.ok(!(await inbox(garcia)).some((m) => m.id === message.id));
    assert.ok(!ok(await api('GET', '/messages?pageSize=200', { token: exploitation })).items.some((m) => m.id === message.id), 'invisible de l\'exploitation');

    // Figé : ni modification, ni second envoi
    const locked = await api('PATCH', `/warnings/${warning.id}`, { token: rh, body: { reason: 'Autre motif' } });
    assert.equal(locked.status, 409);
    assert.equal(locked.body.code, 'WARNING_LOCKED');
    assert.equal((await api('PATCH', `/warnings/${warning.id}`, { token: admin, body: { description: null } })).status, 409, 'l\'administrateur non plus');
    assert.equal((await api('POST', `/warnings/${warning.id}/send`, { token: rh })).status, 409);
    assert.equal(ok(await api('GET', `/warnings/${warning.id}`, { token: rh })).reason, `Retards répétés ${run}`);

    // Accusé du conducteur
    ok(await api('POST', `/me/messages/${message.id}/read`, { token: petit }));
    assert.equal(ok(await api('GET', `/warnings/${warning.id}`, { token: rh })).ack.state, 'READ');

    // Archivage : sort de la liste courante, reste lisible, pas de retour en arrière
    assert.ok(ok(await api('GET', `/warnings?driverId=${driverId}`, { token: rh })).items.some((w) => w.id === warning.id));
    const archived = ok(await api('POST', `/warnings/${warning.id}/archive`, { token: rh }));
    assert.ok(archived.archivedAt);
    assert.equal((await api('POST', `/warnings/${warning.id}/archive`, { token: rh })).status, 409);
    assert.ok(!ok(await api('GET', `/warnings?driverId=${driverId}`, { token: rh })).items.some((w) => w.id === warning.id));
    assert.ok(ok(await api('GET', `/warnings?driverId=${driverId}&view=archived`, { token: rh })).items.some((w) => w.id === warning.id));
    assert.ok(ok(await api('GET', `/warnings?driverId=${driverId}&view=all`, { token: admin })).items.some((w) => w.id === warning.id));
    assert.equal((await api('PATCH', `/warnings/${warning.id}`, { token: rh, body: { reason: 'x' } })).status, 409);
    assert.equal(await prisma.warning.count({ where: { id: warning.id } }), 1, 'jamais supprimé');
    const trace = await prisma.auditLog.findMany({ where: { entity: 'Warning', entityId: warning.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(trace.map((t) => t.action), ['CREATE', 'UPDATE', 'SEND', 'UPDATE']);
  });

  test('avertissement : créé et envoyé d\'un coup ; conducteur suspendu : rien n\'est envoyé', async () => {
    const driverId = await driverOf('p.garcia@convoi.example');
    const sent = ok(await api('POST', '/warnings', { token: rh, body: { driverId, reason: `Envoi direct ${run}`, occurredAt: dayIso(0), send: true } }), 201);
    assert.equal(sent.locked, true);
    assert.equal(sent.ack.state, 'SENT');

    await prisma.driver.update({ where: { id: driverId }, data: { status: 'SUSPENDED' } });
    try {
      assert.equal((await api('POST', '/warnings', { token: rh, body: { driverId, reason: `Suspendu ${run}`, occurredAt: dayIso(0), send: true } })).status, 409);
      assert.equal(await prisma.warning.count({ where: { reason: `Suspendu ${run}` } }), 0, 'tout ou rien');
      // L'enregistrement seul reste possible (le motif est consigné, rien n'est envoyé)
      const draft = ok(await api('POST', '/warnings', { token: rh, body: { driverId, reason: `Brouillon ${run}`, occurredAt: dayIso(0) } }), 201);
      assert.equal((await api('POST', `/warnings/${draft.id}/send`, { token: rh })).status, 409);
    } finally {
      await prisma.driver.update({ where: { id: driverId }, data: { status: 'ACTIVE' } });
    }
  });

  test('planification FCO : échéances, session planifiée, document renouvelé, session effectuée', async () => {
    const driverId = await driverOf('l.petit@convoi.example');
    // Une FCO qui expire bientôt, et un FIMO plus lointain
    const doc = async (type, days) => {
      const form = new FormData();
      form.append('type', type);
      form.append('expiresAt', dayIso(days));
      return ok(await api('POST', `/drivers/${driverId}/documents`, { token: rh, form }), 201);
    };
    const oldFco = await doc('FCO', 12);
    await doc('FIMO_CQC', 400);

    const plan = ok(await api('GET', '/fco-planning', { token: rh }));
    const row = plan.items.find((r) => r.driver.id === driverId);
    assert.equal(row.due.type, 'FCO', 'l\'échéance la plus proche d\'abord');
    assert.equal(row.due.status, 'EXPIRING');
    assert.equal(row.due.daysLeft, 12);
    assert.equal(row.documents.length, 2);
    assert.equal(row.session, null);
    assert.equal(plan.summary.total, plan.items.length);
    const times = plan.items.map((r) => r.due?.expiresAt ? new Date(r.due.expiresAt).getTime() : Infinity);
    assert.deepEqual(times, [...times].sort((a, b) => a - b), 'triés par échéance');
    assert.ok(ok(await api('GET', '/fco-planning?view=unplanned', { token: rh })).items.some((r) => r.driver.id === driverId));
    assert.ok(!ok(await api('GET', '/fco-planning?view=planned', { token: rh })).items.some((r) => r.driver.id === driverId));
    assert.equal((await api('GET', '/fco-planning?view=x', { token: rh })).status, 400);
    assert.ok(plan.items.every((r) => r.driver.status === 'ACTIVE'));

    // Planifier une session : elle apparaît sur la ligne, et le conducteur la reçoit
    const [session] = ok(await api('POST', '/appointments', { token: rh, body: { driverIds: [driverId], kind: 'FCO', subject: 'Formation continue FCO', scheduledAt: inDays(8, 8), location: 'Centre de formation de Bourgoin', send: true } }), 201);
    let after = ok(await api('GET', '/fco-planning', { token: rh })).items.find((r) => r.driver.id === driverId);
    assert.equal(after.session.id, session.id);
    assert.equal(after.session.ack.state, 'SENT');
    assert.equal(after.renewedDocument, null);
    assert.ok(ok(await api('GET', '/fco-planning?view=planned', { token: rh })).items.some((r) => r.driver.id === driverId));
    assert.ok(!ok(await api('GET', '/fco-planning?view=unplanned', { token: rh })).items.some((r) => r.driver.id === driverId));
    assert.equal(ok(await api('GET', '/fco-planning', { token: rh })).summary.planned >= 1, true);

    // Le document renouvelé arrive : la ligne le signale
    const renewed = await doc('FCO', 1900);
    after = ok(await api('GET', '/fco-planning', { token: rh })).items.find((r) => r.driver.id === driverId);
    assert.equal(after.renewedDocument.id, renewed.id);
    assert.equal(after.due.type, 'FIMO_CQC', 'l\'ancienne FCO est archivée');
    assert.ok(oldFco.id !== renewed.id);

    // Avant le jour de la session, « effectuée » est refusé ; le jour venu, il est permis
    assert.equal((await api('POST', `/appointments/${session.id}/complete`, { token: rh, body: {} })).status, 409);
    await prisma.appointment.update({ where: { id: session.id }, data: { scheduledAt: new Date(Date.now() - 60_000) } });

    // Document d'un autre conducteur : refusé ; sans document indiqué, l'API retient le renouvelé
    const otherDoc = await prisma.driverDocument.findFirstOrThrow({ where: { driverId: { not: driverId }, archivedAt: null } });
    assert.equal((await api('POST', `/appointments/${session.id}/complete`, { token: rh, body: { documentId: otherDoc.id } })).status, 400);
    const done = ok(await api('POST', `/appointments/${session.id}/complete`, { token: rh, body: {} }));
    assert.equal(done.status, 'DONE');
    assert.equal(done.documentId, renewed.id);
    assert.equal(done.document.type, 'FCO');
    after = ok(await api('GET', '/fco-planning', { token: rh })).items.find((r) => r.driver.id === driverId);
    assert.equal(after.session, null, 'la session effectuée sort du planning');
  });

  test('ni le conducteur ni une autre réponse de l\'API ne renvoient avertissements ou rendez-vous', async () => {
    const driverId = await driverOf('p.garcia@convoi.example');
    const secret = `Secret ${run}`;
    ok(await api('POST', '/warnings', { token: rh, body: { driverId, reason: secret, description: secret, occurredAt: dayIso(-1) } }), 201);
    for (const [token, path] of [[garcia, '/me/profile'], [garcia, '/me/messages'], [rh, `/drivers/${driverId}`], [rh, '/drivers'], [exploitation, `/drivers/${driverId}`], [exploitation, '/messages'], [admin, '/alerts']]) {
      const response = await api('GET', path, { token });
      assert.equal(response.status, 200, path);
      assert.ok(!JSON.stringify(response.body).includes(secret), `${path} ne doit pas contenir l'avertissement`);
    }
  });
});
