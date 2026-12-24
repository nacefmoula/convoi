// Compteur de congés payés : règles de calcul (fonctions pures, montants refaits à la main) puis parcours dans l'API.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { LEAVE_RULES_DEFAULTS, convert, leaveCounter, leaveDays, monthRights } from '../dist/common/leave-rights.js';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const d = (day) => new Date(`${day}T00:00:00Z`);
const iso = (date) => date.toISOString().slice(0, 10);
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const leave = (type, from, to, extra = {}) => ({ type, startDate: d(from), endDate: d(to), ...extra });
const NONE = { hiredAt: null, leftOn: null, opening: null, adjustments: [], approved: [], pending: [] };
const count = (input, asOf, rules = {}) => leaveCounter({ ...NONE, ...input }, { ...LEAVE_RULES_DEFAULTS, ...rules }, d(asOf));

describe('jours décomptés', () => {
  test('ouvrables : samedi compris jusqu’à la reprise, ni dimanche ni jour férié', () => {
    const cases = [
      ['2026-06-08', '2026-06-12', 6, 'du lundi au vendredi : le samedi compte'],
      ['2026-06-08', '2026-06-14', 6, 'du lundi au dimanche : même résultat'],
      ['2026-06-06', '2026-06-12', 6, 'le samedi d’avant ne compte pas : personne n’aurait travaillé'],
      ['2026-06-12', '2026-06-12', 2, 'un vendredi seul : vendredi et samedi'],
      ['2026-06-11', '2026-06-11', 1, 'un jeudi seul'],
      ['2026-08-03', '2026-08-28', 23, 'août : 4 semaines moins le samedi 15 août'],
      ['2026-05-14', '2026-05-14', 0, 'Ascension seule'],
      ['2026-05-13', '2026-05-15', 3, 'pont de l’Ascension : mercredi, vendredi, samedi'],
      ['2026-06-13', '2026-06-14', 0, 'un week-end'],
      ['2026-12-28', '2027-01-08', 11, 'à cheval sur deux années, sans le 1er janvier'],
    ];
    for (const [from, to, expected, label] of cases) assert.equal(leaveDays(d(from), d(to), 'OUVRABLES'), expected, label);
    assert.equal(leaveDays(d('2026-06-08'), d('2026-06-12'), 'OUVRES'), 5);
    assert.equal(leaveDays(d('2026-08-03'), d('2026-08-28'), 'OUVRES'), 20);
  });
});

describe('droits acquis', () => {
  test('2,5 jours par mois, 30 par an, à la fin de chaque mois ; période du 1er juin au 31 mai', () => {
    const at = (asOf) => count({ hiredAt: d('2025-06-01') }, asOf);
    assert.equal(at('2025-06-30').acquired, 0, 'le mois n’est pas fini');
    assert.equal(at('2025-07-01').acquired, 2.5);
    assert.equal(at('2025-12-23').acquired, 15);
    assert.equal(at('2026-06-01').acquired, 30, 'jamais plus de 30 par période');
    assert.equal(at('2026-12-23').acquired, 45);
    assert.deepEqual(at('2026-12-23').periods.map((p) => [p.label, p.acquired, p.closed]), [['2025-2026', 30, true], ['2026-2027', 15, false]]);
  });

  test('entrée en cours de mois : 24 jours du lundi au samedi valent un mois', () => {
    // Du 16 au 30 juin 2025 : 13 jours (lundi au samedi) -> 13 x 2,5 / 24 = 1,354
    assert.equal(count({ hiredAt: d('2025-06-16') }, '2025-07-01').acquired, 1.35);
    // Entrée le lundi 3 mars : 25 jours, un mois complet
    assert.equal(count({ hiredAt: d('2025-03-03') }, '2025-04-01').acquired, 2.5);
    // Mars à mai 2025 = 3 mois -> 7,5, arrondis à 8 à la fin de la période
    assert.equal(count({ hiredAt: d('2025-03-03') }, '2025-06-01').acquired, 8);
  });

  test('sortie en cours de mois : le mois compte jusqu’au dernier jour, puis plus rien ; total arrondi au jour supérieur', () => {
    // Juin et juillet complets (5) + du 1er au 14 août 2025 : 12 jours -> 1,25 ; 6,25 -> 7
    const gone = { hiredAt: d('2025-06-01'), leftOn: d('2025-08-14') };
    assert.equal(count(gone, '2025-08-14').acquired, 7);
    assert.equal(count(gone, '2026-08-14').acquired, 7, 'plus aucun droit après la sortie');
    assert.equal(count(gone, '2025-08-13').acquired, 5, 'avant la sortie : mois terminés seulement');
    assert.equal(count(gone, '2025-09-01').countedUntil, '2025-08-14');
  });

  test('maladie non professionnelle : 2 jours par mois, 24 par an au plus ; liée au travail : 2,5', () => {
    const year = leave('MALADIE', '2025-06-01', '2026-05-31');
    assert.equal(count({ hiredAt: d('2025-06-01'), approved: [year] }, '2026-06-01').acquired, 24);
    assert.equal(count({ hiredAt: d('2025-06-01'), approved: [{ ...year, workRelated: true }] }, '2026-06-01').acquired, 30);
    // Exemple officiel (travail-emploi.gouv.fr) : 4 mois d'arrêt, 8 mois travaillés -> 8 x 2,5 + 4 x 2 = 28
    assert.equal(count({ hiredAt: d('2025-06-01'), approved: [leave('MALADIE', '2025-09-01', '2025-12-31')] }, '2026-06-01').acquired, 28);
    // Juin 2025 : 25 jours, dont 12 d'arrêt (16 au 28) et 13 travaillés -> 13 x 5/48 + 11 x 4/48 = 2,27
    assert.equal(monthRights(d('2025-06-01'), d('2025-06-30'), [leave('MALADIE', '2025-06-16', '2025-06-28')]), 13 * 5 + 11 * 4);
  });

  test('congé sans solde : aucun droit ; congés payés, RTT et absences autorisées : comme du travail', () => {
    // Juillet 2025 : 27 jours, dont 12 sans solde -> 15 travaillés -> 15 x 5/48 = 1,5625
    assert.equal(count({ hiredAt: d('2025-07-01'), approved: [leave('SANS_SOLDE', '2025-07-07', '2025-07-19')] }, '2025-08-01').acquired, 1.56);
    for (const type of ['CONGES_PAYES', 'RTT', 'AUTRE']) assert.equal(count({ hiredAt: d('2025-07-01'), approved: [leave(type, '2025-07-07', '2025-07-19')] }, '2025-08-01').acquired, 2.5, type);
  });

  test('jours ouvrés : 25 par an ; période commençant en janvier', () => {
    const at = (asOf, rules) => count({ hiredAt: d('2025-01-01') }, asOf, rules).periods.map((p) => [p.label, p.acquired]);
    assert.deepEqual(at('2026-06-01', { unit: 'OUVRES' }), [['2024-2025', 11], ['2025-2026', 25]], 'janvier à mai : 12,5 -> 13 ouvrables -> 10,83 -> 11 ouvrés');
    assert.deepEqual(at('2026-01-01', { periodStartMonth: 1 }), [['2025', 30]]);
    assert.deepEqual([convert(3000, 'OUVRABLES', 'OUVRES'), convert(2500, 'OUVRES', 'OUVRABLES')], [2500, 3000]);
  });
});

describe('solde', () => {
  test('acquis - pris - en attente = restant ; le solde initial remplace tout ce qui le précède', () => {
    const c = count({
      hiredAt: d('2020-01-06'),
      opening: { days: 14, on: d('2025-06-01'), unit: 'OUVRABLES' },
      adjustments: [{ days: -1, on: d('2025-09-01'), unit: 'OUVRABLES' }],
      approved: [leave('CONGES_PAYES', '2025-05-12', '2025-05-16'), leave('CONGES_PAYES', '2025-08-04', '2025-08-08')],
      pending: [leave('CONGES_PAYES', '2026-01-05', '2026-01-09')],
    }, '2025-12-23');
    assert.deepEqual([c.opening, c.adjustments, c.acquired, c.taken, c.pending, c.remaining], [14, -1, 28, 6, 6, 16]);
    assert.equal(c.toVerify, false);
  });

  test('solde initial : l’année entière reste plafonnée à 30 jours, quelle que soit sa date', () => {
    const after = (opening, unit = 'OUVRABLES', hiredAt = d('2020-01-06')) => count({ hiredAt, opening: { ...opening, on: d(opening.on), unit } }, '2027-06-15', { unit });
    // Sept mois (17,5 j) ou six mois (15 j) au bulletin : les mois suivants complètent l'année à 30, jamais 30,5 ni 31
    for (const on of ['2026-12-31', '2027-01-01', '2027-01-15']) assert.deepEqual([after({ days: 17.5, on }).acquired, after({ days: 17.5, on }).periods[0].acquired], [30, 12.5], on);
    for (const on of ['2026-11-30', '2026-12-01']) assert.equal(after({ days: 15, on }).acquired, 30, on);
    assert.equal(after({ days: 14.58, on: '2026-12-31' }, 'OUVRES').acquired, 25);
    // Solde au dernier jour de l'année de référence : l'année suivante commence à zéro
    assert.deepEqual(after({ days: 30, on: '2026-05-31' }).periods.map((p) => [p.label, p.acquired]), [['2026-2027', 30]]);
    // Date d'entrée inconnue : le plafond tient quand même
    for (const on of ['2026-12-31', '2027-01-01']) assert.equal(after({ days: 17.5, on }, 'OUVRABLES', null).acquired, 30, on);
    // Des jours restants de l'année d'avant ne sont pas rabotés par le plafond
    assert.equal(after({ days: 25, on: '2026-11-30' }).acquired, 40);
  });

  test('solde initial : un congé à cheval se déduit pour sa partie d’après, un ajustement antérieur est déjà compris', () => {
    const opening = { days: 10, on: d('2027-01-01'), unit: 'OUVRABLES' };
    const straddling = count({ hiredAt: d('2020-01-06'), opening, approved: [leave('CONGES_PAYES', '2026-12-28', '2027-01-08')] }, '2027-01-20');
    assert.equal(straddling.taken, 7, '2, 4, 5, 6, 7, 8 et 9 janvier');
    const asked = count({ hiredAt: d('2020-01-06'), opening, pending: [leave('CONGES_PAYES', '2026-12-28', '2027-01-08')] }, '2027-01-20');
    assert.deepEqual([asked.pending, asked.remaining], [7, 3]);
    assert.equal(count({ hiredAt: d('2020-01-06'), opening, approved: [leave('CONGES_PAYES', '2026-12-21', '2026-12-31')] }, '2027-01-20').taken, 0);
    const adjusted = count({ hiredAt: d('2020-01-06'), opening, adjustments: [{ days: -2, on: d('2026-11-10'), unit: 'OUVRABLES' }, { days: 1, on: d('2027-01-01'), unit: 'OUVRABLES' }] }, '2027-01-20');
    assert.deepEqual([adjusted.adjustments, adjusted.acquired], [1, 11]);
  });

  test('reprendre le compteur à une date ne change jamais la suite : 3 000 cas tirés au hasard', () => {
    let seed = 7;
    const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let i = 0; i < 3000; i++) {
      const hiredAt = addDays(d('2022-01-01'), random(1200));
      const on = addDays(hiredAt, 40 + random(900));
      const asOf = addDays(on, random(700));
      const unit = ['OUVRABLES', 'OUVRES'][random(2)];
      const approved = [];
      for (let from = addDays(hiredAt, random(90)); from < asOf && approved.length < 8; ) {
        const to = addDays(from, random(20));
        approved.push(leave(['CONGES_PAYES', 'CONGES_PAYES', 'MALADIE', 'SANS_SOLDE'][random(4)], iso(from), iso(to)));
        from = addDays(to, 1 + random(120));
      }
      const leftOn = random(4) ? null : addDays(on, 1 + random(400));
      const input = { hiredAt, leftOn, approved };
      // Ce que montrait le compteur au moment de la reprise : droits des mois terminés, moins les jours pris jusque-là
      const monthEnd = addDays(on, 1).getUTCDate() === 1;
      const known = count({ ...input, leftOn: null, approved: approved.filter((l) => l.type !== 'CONGES_PAYES') }, iso(monthEnd ? addDays(on, 1) : on), { unit });
      const whole = count(input, iso(asOf), { unit });
      const taken = whole.taken - count({ ...input, opening: { days: 0, on, unit } }, iso(asOf), { unit }).taken;
      const days = Math.round((known.acquired - taken) * 100) / 100;
      const resumed = count({ ...input, opening: { days, on, unit } }, iso(asOf), { unit });
      const label = `${iso(hiredAt)} ${iso(on)} ${iso(asOf)} ${unit} ${leftOn && iso(leftOn)}`;
      assert.ok(Math.abs(resumed.remaining - whole.remaining) < 0.02, `${label} : ${resumed.remaining} au lieu de ${whole.remaining}`);
    }
  });

  test('sans solde initial, une ancienneté longue est signalée « à vérifier »', () => {
    assert.equal(count({ hiredAt: d('2020-01-06') }, '2025-12-23').toVerify, true);
    assert.equal(count({ hiredAt: d('2025-09-01') }, '2025-12-23').toVerify, false);
    const unknown = count({}, '2025-12-23');
    assert.deepEqual([unknown.from, unknown.toVerify], [null, true]);
  });

  test('report : jamais perdu par défaut, seulement signalé ; perdu si la règle le dit, les plus anciens pris d’abord', () => {
    const input = { hiredAt: d('2023-06-01'), approved: [leave('CONGES_PAYES', '2024-07-01', '2024-07-19')] }; // 18 jours ouvrables
    const kept = count(input, '2025-12-23');
    // 2023-2024 : 30 acquis, 18 pris, 12 restants ; année de prise finie le 31/05/2025
    assert.deepEqual([kept.acquired, kept.lost, kept.overdue, kept.remaining], [75, 0, 12, 57]);
    const lost = count(input, '2025-12-23', { carryOver: 'EXPIRE', carryOverMonths: 0 });
    assert.deepEqual([lost.acquired, lost.lost, lost.overdue, lost.remaining], [63, 12, 0, 45]);
    const later = count(input, '2025-12-23', { carryOver: 'EXPIRE', carryOverMonths: 15 });
    assert.deepEqual([later.lost, later.overdue], [0, 12], 'encore dans le délai de report');
  });

  test('un congé pris d’avance laisse un solde négatif, rattrapé par les mois suivants', () => {
    const input = { hiredAt: d('2025-06-01'), approved: [leave('CONGES_PAYES', '2025-07-07', '2025-07-11')] };
    assert.equal(count(input, '2025-07-15').remaining, -3.5);
    assert.equal(count(input, '2025-10-01').remaining, 4);
  });
});

describe('dans l’API', () => {
  let rh, exploitation, compta, driver, token;
  const start = addDays(today(), -400);
  before(async () => {
    await startApi();
    [rh, exploitation, compta] = await Promise.all(['rh', 'exploitation', 'compta'].map(async (n) => (await login(`${n}@convoi.example`)).accessToken));
    const email = `compteur.${run}@convoi.example`;
    const created = ok(await api('POST', '/drivers', { token: rh, body: { email, firstName: 'Camille', lastName: 'Compteur', hiredAt: iso(start) } }), 201);
    await api('POST', '/auth/activate', { body: { email, code: created.activationCode, password: PASSWORD } });
    driver = created.driver;
    token = (await login(email, { device: device(`cpt-${run}`) })).accessToken;
  });
  after(stopApi);
  const detail = async () => ok(await api('GET', `/drivers/${driver.id}/leave-counter`, { token: rh }));

  test('réservé à la RH ; le conducteur ne lit que le sien, avec la mention', async () => {
    for (const [method, path] of [['GET', '/leaves/counters'], ['GET', '/leaves/rules'], ['PUT', '/leaves/rules'], ['GET', `/drivers/${driver.id}/leave-counter`], ['PUT', `/drivers/${driver.id}/leave-opening`], ['POST', `/drivers/${driver.id}/leave-adjustments`]]) {
      for (const [name, t] of Object.entries({ exploitation, compta, conducteur: token })) assert.equal((await api(method, path, { token: t, body: method === 'GET' ? undefined : {} })).status, 403, `${name} ${method} ${path}`);
    }
    const mine = ok(await api('GET', '/me/leaves', { token }));
    assert.equal(mine.note, 'Estimation, le bulletin de paie fait foi.');
    assert.deepEqual(mine.counter, (await detail()).counter);
    assert.ok(mine.counter.acquired > 30 && mine.counter.toVerify);
    // La fiche conducteur, lisible par l'exploitation, ne porte plus aucun solde
    const file = ok(await api('GET', `/drivers/${driver.id}`, { token: exploitation }));
    assert.ok(!Object.keys(file).some((key) => /leave/i.test(key)), Object.keys(file).join());
  });

  test('solde initial : date et jours ensemble, pas dans le futur ni avant l’entrée ; effaçable ; journalisé', async () => {
    const put = (body) => api('PUT', `/drivers/${driver.id}/leave-opening`, { token: rh, body });
    assert.equal((await put({ days: 5, on: null })).status, 400);
    assert.equal((await put({ days: 5, on: iso(addDays(today(), 1)) })).status, 400);
    assert.equal((await put({ days: 5, on: iso(addDays(start, -1)) })).status, 400);
    const set = ok(await put({ days: 12.5, on: iso(today()) }));
    assert.deepEqual([set.counter.opening, set.counter.acquired, set.counter.toVerify], [12.5, 12.5, false]);
    ok(await put({ days: null, on: null }));
    assert.equal((await detail()).opening, null);
    ok(await put({ days: 12.5, on: iso(today()) }));
    assert.ok(await prisma.auditLog.count({ where: { entity: 'Driver', entityId: driver.id, action: 'UPDATE' } }) >= 3);
  });

  test('ajustement : motif obligatoire, visible dans l’historique, jamais supprimé', async () => {
    const add = (body, t = rh) => api('POST', `/drivers/${driver.id}/leave-adjustments`, { token: t, body });
    assert.equal((await add({ days: 1, reason: '   ' })).status, 400);
    assert.equal((await add({ days: 0, reason: 'Rien' })).status, 400);
    assert.equal((await add({ days: 1, reason: 'Trop tôt', on: iso(addDays(start, -10)) })).status, 400);
    const after = ok(await add({ days: -1.5, reason: 'Régularisation paie' }), 201);
    assert.deepEqual([after.counter.adjustments, after.counter.remaining], [-1.5, 11]);
    assert.deepEqual([after.adjustments[0].reason, after.adjustments[0].days], ['Régularisation paie', -1.5]);
    assert.ok(after.adjustments[0].createdBy.lastName);
    assert.ok(await prisma.auditLog.findFirst({ where: { entity: 'LeaveAdjustment', entityId: after.adjustments[0].id } }));
  });

  test('demande au-delà du solde : envoyée, signalée, validée quand même ; annulée, les jours reviennent', async () => {
    let monday = addDays(today(), 60);
    while (monday.getUTCDay() !== 1) monday = addDays(monday, 1);
    const period = { startDate: iso(monday), endDate: iso(addDays(monday, 25)) };
    const preview = ok(await api('GET', `/me/leaves/days?type=CONGES_PAYES&startDate=${period.startDate}&endDate=${period.endDate}`, { token }));
    assert.ok(preview.excess.days > 0 && preview.excess.projected > preview.excess.available, JSON.stringify(preview));
    const sent = ok(await api('POST', '/me/leaves', { token, body: { type: 'CONGES_PAYES', ...period } }), 201);
    assert.deepEqual([sent.counter.pending, sent.counter.remaining], [preview.days, Math.round((11 - preview.days) * 100) / 100]);
    const id = sent.items[0].id;
    const seen = ok(await api('GET', `/leaves/${id}`, { token: rh }));
    assert.deepEqual([seen.days, seen.unit, seen.excess.days], [preview.days, 'OUVRABLES', preview.excess.days]);
    ok(await api('POST', `/leaves/${id}/approve`, { token: rh, body: {} }));
    assert.deepEqual([(await detail()).counter.taken, (await detail()).counter.pending], [preview.days, 0]);
    ok(await api('POST', `/leaves/${id}/cancel`, { token: rh, body: { note: 'Reporté' } }));
    assert.equal((await detail()).counter.remaining, 11);
  });

  test('jours ouvrables ou ouvrés : le réglage convertit tout, et revient sans perte', async () => {
    const before = (await detail()).counter;
    const rules = (unit) => api('PUT', '/leaves/rules', { token: rh, body: { unit, periodStartMonth: 6, carryOver: 'KEEP', carryOverMonths: 15 } });
    assert.equal((await rules('SEMAINES')).status, 400);
    ok(await rules('OUVRES'));
    const worked = (await detail()).counter;
    assert.deepEqual([worked.unit, worked.opening], ['OUVRES', 10.42]);
    ok(await rules('OUVRABLES'));
    assert.deepEqual((await detail()).counter, before);
  });

  test('arrêt lié au travail : précisé par la RH, seulement sur un arrêt maladie', async () => {
    const sick = await prisma.leave.create({ data: { driverId: driver.id, type: 'MALADIE', startDate: addDays(today(), -20), endDate: addDays(today(), -18), days: 1 } });
    ok(await api('POST', `/leaves/${sick.id}/approve`, { token: rh, body: { workRelated: true } }));
    assert.equal((await prisma.leave.findUnique({ where: { id: sick.id } })).workRelated, true);
    assert.equal(ok(await api('PUT', `/leaves/${sick.id}/work-related`, { token: rh, body: { workRelated: false } })).workRelated, false);
    const rtt = await prisma.leave.create({ data: { driverId: driver.id, type: 'RTT', startDate: addDays(today(), -10), endDate: addDays(today(), -10), days: 1 } });
    assert.equal((await api('PUT', `/leaves/${rtt.id}/work-related`, { token: rh, body: { workRelated: true } })).status, 400);
  });

  test('sortie : la date se pose seule, les droits s’arrêtent ; elle s’efface au retour', async () => {
    const patch = (body) => api('PATCH', `/drivers/${driver.id}`, { token: rh, body });
    assert.equal((await patch({ leftOn: iso(addDays(start, -1)) })).status, 400);
    assert.equal(ok(await patch({ status: 'LEFT' })).leftOn.slice(0, 10), iso(today()));
    assert.ok(!ok(await api('GET', '/leaves/counters', { token: rh })).items.some((i) => i.id === driver.id));
    assert.equal((await detail()).counter.countedUntil, iso(today()));
    assert.equal(ok(await patch({ status: 'ACTIVE' })).leftOn, null);
    assert.equal(ok(await patch({ leftOn: iso(addDays(today(), 30)) })).leftOn.slice(0, 10), iso(addDays(today(), 30)), 'un départ prévu');
    // Congés de fin de contrat : une date de sortie trop tôt les rendrait, la RH doit le savoir
    const last = await prisma.leave.create({ data: { driverId: driver.id, type: 'CONGES_PAYES', status: 'APPROVED', startDate: addDays(today(), 21), endDate: addDays(today(), 28), days: 6 } });
    const early = iso(addDays(today(), 20));
    const asked = await patch({ leftOn: early });
    assert.deepEqual([asked.status, asked.body.code], [409, 'LEAVES_AFTER_EXIT']);
    ok(await patch({ leftOn: iso(addDays(today(), 28)) }));
    assert.equal(ok(await patch({ leftOn: early, leavesChecked: true })).leftOn.slice(0, 10), early);
    ok(await patch({ phone: '0100000000' }));
    await prisma.leave.delete({ where: { id: last.id } });
  });

  test('un conducteur sans date d’entrée : compteur impossible, demande acceptée sans fausse alerte', async () => {
    const email = `sansdate.${run}@convoi.example`;
    const created = ok(await api('POST', '/drivers', { token: rh, body: { email, firstName: 'Noé', lastName: 'Sansdate' } }), 201);
    await api('POST', '/auth/activate', { body: { email, code: created.activationCode, password: PASSWORD } });
    const t = (await login(email, { device: device(`sd-${run}`) })).accessToken;
    let monday = addDays(today(), 60);
    while (monday.getUTCDay() !== 1) monday = addDays(monday, 1);
    const sent = ok(await api('POST', '/me/leaves', { token: t, body: { type: 'CONGES_PAYES', startDate: iso(monday), endDate: iso(addDays(monday, 4)) } }), 201);
    assert.equal(sent.counter.from, null);
    assert.equal(ok(await api('GET', `/leaves/${sent.items[0].id}`, { token: rh })).excess, null);
  });
});
