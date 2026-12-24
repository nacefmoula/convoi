// Congés : décompte, solde, chevauchements, décision de la RH.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { publicHolidays, workingDays } from '../dist/common/working-days.js';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const utc = (day) => new Date(`${day}T00:00:00Z`);
const iso = (date) => date.toISOString().slice(0, 10);
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
/** Lundi d'une semaine sans jour férié, au moins `weeks` semaines plus tard. */
function monday(weeks) {
  let day = addDays(today(), weeks * 7);
  while (day.getUTCDay() !== 1 || workingDays(day, addDays(day, 4)) !== 5) day = addDays(day, 1);
  return day;
}

test('jours ouvrés : ni week-ends, ni jours fériés', () => {
  assert.deepEqual(publicHolidays(2026), [
    '2026-01-01', '2026-04-06', '2026-05-01', '2026-05-08', '2026-05-14', '2026-05-25', '2026-07-14', '2026-08-15', '2026-11-01', '2026-11-11', '2026-12-25',
  ]);
  assert.ok(publicHolidays(2027).includes('2027-03-29'), 'lundi de Pâques 2027');
  assert.equal(workingDays(utc('2026-12-22'), utc('2026-12-31')), 7);
  assert.equal(workingDays(utc('2026-12-25'), utc('2026-12-27')), 0);
  assert.equal(workingDays(utc('2026-12-28'), utc('2027-01-04')), 5, 'à cheval sur deux années');
});

describe('congés', () => {
  let rh, exploitation, alice, alicePhone, bruno;
  const first = monday(3);
  const second = monday(8);
  const week = (start) => ({ startDate: iso(start), endDate: iso(addDays(start, 6)) });

  before(async () => {
    await startApi();
    [rh, exploitation] = [(await login('rh@convoi.example')).accessToken, (await login('exploitation@convoi.example')).accessToken];
    const newDriver = async (name) => {
      const email = `${name}.conge.${run}@convoi.example`;
      const { activationCode, driver } = ok(await api('POST', '/drivers', { token: rh, body: { email, firstName: name, lastName: 'Congé' } }), 201);
      await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } });
      return { id: driver.id, email, token: (await login(email, { device: device(`cg-${name}-${run}`) })).accessToken };
    };
    [alice, bruno] = [await newDriver('alice'), await newDriver('bruno')];
    alicePhone = (await login(alice.email, { device: device(`cg-perso-${run}`) })).accessToken;
  });
  after(stopApi);

  const ask = (token, body) => api('POST', '/me/leaves', { token, body: { type: 'CONGES_PAYES', ...body } });
  const mine = async (token = alice.token) => ok(await api('GET', '/me/leaves', { token }));
  const decide = (id, step, body = {}, token = rh) => api('POST', `/leaves/${id}/${step}`, { token, body });
  let request;

  const opening = (driver, days, token = rh) => api('PUT', `/drivers/${driver.id}/leave-opening`, { token, body: { days, on: iso(today()) } });

  test('solde initial géré par la RH seulement ; les demandes en attente sont déduites, un dépassement ne bloque pas', async () => {
    assert.equal((await opening(alice, 8, exploitation)).status, 403);
    assert.equal((await opening(alice, 'beaucoup')).status, 400);
    // Décompte en jours ouvrés pour ce fichier ; les jours ouvrables ont leurs propres tests (compteur-conges.test.mjs)
    ok(await api('PUT', '/leaves/rules', { token: rh, body: { unit: 'OUVRES', periodStartMonth: 6, carryOver: 'KEEP', carryOverMonths: 15 } }));
    ok(await opening(alice, 8));

    const period = week(first);
    assert.deepEqual(ok(await api('GET', `/me/leaves/days?startDate=${period.startDate}&endDate=${period.endDate}`, { token: alice.token })), { days: 5, unit: 'OUVRES', excess: null });
    const { items, balance, pendingDays } = ok(await ask(alicePhone, { ...period, comment: 'Famille' }), 201);
    [request] = items;
    assert.deepEqual([request.status, Number(request.days), Number(balance), pendingDays], ['PENDING', 5, 8, 5]);
    assert.equal((await mine()).items[0].id, request.id, 'demandé du téléphone personnel, visible sur la tablette');

    // 5 + 5 jours pour un solde de 8 : la demande part, le dépassement est signalé au conducteur et à la RH
    const { startDate, endDate } = week(second);
    const preview = ok(await api('GET', `/me/leaves/days?type=CONGES_PAYES&startDate=${startDate}&endDate=${endDate}`, { token: alice.token }));
    assert.deepEqual([preview.days, preview.unit, preview.excess.days, preview.excess.available], [5, 'OUVRES', 2, 3]);
    const over = ok(await ask(alice.token, week(second)), 201).items.find((l) => l.startDate.startsWith(startDate));
    const pending = ok(await api('GET', `/leaves?status=PENDING&driverId=${alice.id}`, { token: rh })).items;
    assert.equal(pending.find((l) => l.id === over.id).excess.days, 2);
    assert.equal(pending.find((l) => l.id === request.id).excess, null, 'la première demande tient dans le solde');
    ok(await api('POST', `/me/leaves/${over.id}/cancel`, { token: alice.token }));
    ok(await ask(alice.token, { ...week(second), type: 'SANS_SOLDE' }), 201);
  });

  test('périodes refusées : passé, fin avant début, week-end seul, chevauchement', async () => {
    const past = iso(addDays(today(), -3));
    assert.equal((await ask(bruno.token, { type: 'SANS_SOLDE', startDate: past, endDate: iso(today()) })).status, 400);
    assert.equal((await ask(alice.token, { type: 'RTT', startDate: iso(addDays(first, 3)), endDate: iso(first) })).status, 400);
    const saturday = addDays(first, 12);
    assert.equal((await ask(alice.token, { type: 'RTT', startDate: iso(saturday), endDate: iso(addDays(saturday, 1)) })).status, 400);
    const overlap = await ask(alice.token, { type: 'RTT', startDate: iso(addDays(first, 4)), endDate: iso(addDays(first, 8)) });
    assert.equal(overlap.status, 409);
    assert.match(overlap.body.message, /déjà un congé en attente/);
    const monday = addDays(today(), -((today().getUTCDay() + 6) % 7) - 7);
    ok(await ask(bruno.token, { type: 'MALADIE', startDate: iso(monday), endDate: iso(addDays(monday, 2)) }), 201);
  });

  test('deux demandes simultanées sur la même période : une seule passe ; sur deux périodes : la plus récente dépasse', async () => {
    ok(await opening(bruno, 5));
    const same = await Promise.all([ask(bruno.token, week(first)), ask(bruno.token, week(first))]);
    assert.deepEqual(same.map((a) => a.status).sort(), [201, 409]);
    ok(await ask(bruno.token, week(second)), 201);
    const { items } = ok(await api('GET', `/leaves?status=PENDING&driverId=${bruno.id}`, { token: rh }));
    assert.deepEqual(items.filter((l) => l.type === 'CONGES_PAYES').map((l) => l.excess?.days ?? 0), [0, 5]);
  });

  test('validation : réservée à la RH, une seule fois, et le solde est débité', async () => {
    assert.equal((await decide(request.id, 'approve', {}, exploitation)).status, 403);
    assert.equal((await api('GET', '/leaves', { token: alice.token })).status, 403);
    const answers = await Promise.all([decide(request.id, 'approve'), decide(request.id, 'approve')]);
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
    const { balance, pendingDays, items } = await mine();
    assert.deepEqual([Number(balance), pendingDays], [3, 0]);
    assert.equal(items.find((l) => l.id === request.id).status, 'APPROVED');
    assert.equal((await api('POST', `/me/leaves/${request.id}/cancel`, { token: alice.token })).status, 409, 'validé : seule la RH annule');
  });

  test('calendrier : absents de la période et jours non ouvrés ; la demande suivante en tient compte', async () => {
    const { startDate, endDate } = week(first);
    const calendar = ok(await api('GET', `/leaves/calendar?startDate=${startDate}&endDate=${endDate}`, { token: rh }));
    assert.deepEqual(calendar.daysOff, [iso(addDays(first, 5)), iso(addDays(first, 6))]);
    assert.ok(calendar.items.some((l) => l.id === request.id));
    const { items } = ok(await api('GET', `/leaves?status=PENDING&driverId=${bruno.id}`, { token: rh }));
    const same = items.find((l) => l.startDate.startsWith(startDate));
    if (same) assert.ok(same.impact.absent >= 1);
  });

  test('annulation par la RH : motif obligatoire, jours recrédités ; refus : motif montré, solde intact', async () => {
    assert.equal((await decide(request.id, 'cancel')).status, 400);
    ok(await decide(request.id, 'cancel', { note: 'Report demandé' }));
    const { balance, items } = await mine();
    assert.equal(Number(balance), 8);
    const other = items.find((l) => l.status === 'PENDING');
    assert.equal((await decide(other.id, 'reject')).status, 400);
    ok(await decide(other.id, 'reject', { note: 'Trop de conducteurs absents' }));
    const refused = (await mine()).items.find((l) => l.id === other.id);
    assert.deepEqual([refused.status, refused.decisionNote], ['REJECTED', 'Trop de conducteurs absents']);
    assert.ok(!('decidedById' in refused));
    assert.ok(await prisma.auditLog.count({ where: { entity: 'Leave', entityId: other.id } }) >= 2);
  });

  test('malade pendant un congé validé : la RH écourte le congé, puis l’arrêt s’enregistre', async () => {
    const start = addDays(today(), -4);
    const leave = await prisma.leave.create({ data: { driverId: bruno.id, type: 'CONGES_PAYES', startDate: start, endDate: addDays(today(), 10), days: 10, status: 'APPROVED' } });
    const sick = () => api('POST', '/me/leaves', { token: bruno.token, body: { type: 'MALADIE', startDate: iso(today()), endDate: iso(addDays(today(), 6)) } });
    const refused = await sick();
    assert.equal(refused.status, 409);
    assert.match(refused.body.message, /appelez le bureau/);

    const shorten = (endDate, token = rh, note = 'Arrêt maladie') => api('POST', `/leaves/${leave.id}/shorten`, { token, body: { endDate: iso(endDate), note } });
    assert.equal((await shorten(addDays(today(), -1), exploitation)).status, 403);
    assert.equal((await shorten(addDays(today(), 10))).status, 400);
    assert.equal((await shorten(addDays(start, -1))).status, 400);
    assert.equal((await shorten(addDays(today(), -1), rh, '')).status, 400, 'motif obligatoire');
    // Il ne resterait qu'un dimanche : refus clair
    const sunday = addDays(today(), 60 - addDays(today(), 60).getUTCDay());
    const other = await prisma.leave.create({ data: { driverId: bruno.id, type: 'CONGES_PAYES', startDate: sunday, endDate: addDays(sunday, 5), days: 5, status: 'APPROVED' } });
    const empty = await api('POST', `/leaves/${other.id}/shorten`, { token: rh, body: { endDate: iso(sunday), note: 'Arrêt' } });
    assert.equal(empty.status, 400);
    assert.match(empty.body.message, /annulez plutôt/);
    await prisma.leave.delete({ where: { id: other.id } });
    const kept = ok(await shorten(addDays(today(), -1)));
    assert.deepEqual([kept.status, kept.endDate.slice(0, 10), kept.startDate.slice(0, 10)], ['APPROVED', iso(addDays(today(), -1)), iso(start)]);
    ok(await sick(), 201);
    assert.equal(await prisma.auditLog.count({ where: { entity: 'Leave', entityId: leave.id, action: 'UPDATE' } }), 1);
  });

  test('le conducteur retire sa demande en attente, pas celle d’un autre', async () => {
    const { items } = ok(await ask(alice.token, week(first)), 201);
    const id = items.find((l) => l.status === 'PENDING').id;
    assert.equal((await api('POST', `/me/leaves/${id}/cancel`, { token: bruno.token })).status, 404);
    const after = ok(await api('POST', `/me/leaves/${id}/cancel`, { token: alice.token }));
    assert.equal(after.pendingDays, 0);
  });
});
