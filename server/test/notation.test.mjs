// Lot 4 : notation mensuelle. SUPER_ADMIN et RH seulement ; le conducteur n'en voit jamais, nulle part (règle 7 du projet).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { today } from '../dist/common/dates.js';
import { CRITERIA, addMonthsTo, globalScore, monthKey, monthOf } from '../dist/common/rating.js';
import { api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const month = (delta = 0) => monthKey(addMonthsTo(monthOf(today()), delta));
const entries = (values, comment) => CRITERIA.map((criterion, i) => ({ criterion, score: values[i], ...(comment && i === 0 ? { comment } : {}) }));

test('note globale : moyenne pondérée arrondie à 1 décimale (la moitié monte), calcul en entiers', () => {
  const same = (scores) => scores.map((score) => ({ score, coefficient: 1 }));
  assert.equal(globalScore(same([8, 7, 9, 6, 8, 10])), 8);
  assert.equal(globalScore(same([8, 8, 8, 8, 8, 9])), 8.2, '49 / 6 = 8,1666...');
  assert.equal(globalScore([{ score: 8.2, coefficient: 1 }, { score: 8.3, coefficient: 1 }]), 8.3, '8,25 monte à 8,3');
  assert.equal(globalScore([{ score: 10, coefficient: 2 }, { score: 0, coefficient: 1 }]), 6.7);
  // Pondérée : 9 × 3 + 5 × 1 sur 4 = 8
  assert.equal(globalScore([{ score: 9, coefficient: 3 }, { score: 5, coefficient: 1 }]), 8);
  // Un coefficient à 0 ignore le critère
  assert.equal(globalScore([{ score: 10, coefficient: 1 }, { score: 0, coefficient: 0 }]), 10);
  assert.equal(globalScore([{ score: 7.1, coefficient: 0.1 }, { score: 7.3, coefficient: 0.1 }]), 7.2, 'pas d\'erreur de virgule flottante');
  assert.throws(() => globalScore([{ score: 5, coefficient: 0 }]));
  assert.equal(CRITERIA.length, 6);
});

describe('notation mensuelle', () => {
  let admin, rh, exploitation, parc, compta, martin, petit, driverOf;
  let savedCoefficients;
  const secret = `Commentaire confidentiel ${run}`;
  const drivers = {};

  before(async () => {
    await startApi();
    const token = async (name) => (await login(`${name}@convoi.example`)).accessToken;
    [admin, rh, exploitation, parc, compta] = [await token('admin'), await token('rh'), await token('exploitation'), await token('parc'), await token('compta')];
    martin = (await login('m.martin@convoi.example', { device: device(`not-m-${run}`) })).accessToken;
    petit = (await login('l.petit@convoi.example', { device: device(`not-p-${run}`) })).accessToken;
    driverOf = async (email) => (await prisma.driver.findFirstOrThrow({ where: { user: { email } } })).id;
    for (const [name, email] of [['martin', 'm.martin@convoi.example'], ['petit', 'l.petit@convoi.example'], ['garcia', 'p.garcia@convoi.example']]) {
      drivers[name] = await driverOf(email);
      await prisma.monthlyRating.deleteMany({ where: { driverId: drivers[name] } }); // le seed de démonstration en a posé
    }
    savedCoefficients = (await prisma.appSetting.findUnique({ where: { key: 'ratingCoefficients' } }))?.value ?? null;
    await prisma.appSetting.deleteMany({ where: { key: 'ratingCoefficients' } }); // départ : tous les coefficients à 1
  });
  after(async () => {
    await prisma.appSetting.deleteMany({ where: { key: 'ratingCoefficients' } });
    if (savedCoefficients) await prisma.appSetting.create({ data: { key: 'ratingCoefficients', value: savedCoefficients } });
    await stopApi();
  });

  test('réservé à la RH et à l\'administrateur ; jamais au conducteur', async () => {
    const id = drivers.martin;
    const calls = [
      ['GET', '/ratings/coefficients'], ['GET', `/ratings/month/${month()}`], ['GET', `/ratings/drivers/${id}`],
      ['PUT', `/ratings/drivers/${id}/${month()}`, { scores: entries([8, 8, 8, 8, 8, 8]) }], ['DELETE', `/ratings/drivers/${id}/${month()}`],
    ];
    for (const [method, url, body] of calls) {
      for (const [who, token] of [['exploitation', exploitation], ['parc', parc], ['compta', compta], ['conducteur', martin]]) {
        assert.equal((await api(method, url, { token, body })).status, 403, `${who} ${method} ${url}`);
      }
      assert.equal((await api(method, url, { body })).status, 401, `sans connexion ${method} ${url}`);
    }
    for (const token of [rh, admin]) {
      assert.equal((await api('GET', '/ratings/coefficients', { token })).status, 200);
      assert.equal((await api('GET', `/ratings/month/${month()}`, { token })).status, 200);
      assert.equal((await api('GET', `/ratings/drivers/${id}`, { token })).status, 200);
    }
    // Les coefficients se règlent dans les Paramètres, par l'administrateur seulement
    const set = { coefficients: Object.fromEntries(CRITERIA.map((c) => [c, 1])) };
    for (const token of [rh, exploitation, parc, compta, martin]) assert.equal((await api('PUT', '/settings/ratingCoefficients', { token, body: set })).status, 403);
  });

  test('coefficients : réglés par l\'administrateur, validés, 1 partout par défaut', async () => {
    assert.deepEqual(ok(await api('GET', '/ratings/coefficients', { token: rh })), Object.fromEntries(CRITERIA.map((c) => [c, 1])));
    const all = (value) => ({ coefficients: Object.fromEntries(CRITERIA.map((c) => [c, value])) });
    const bad = [
      all(-1), all(11), all(0), all(1.234), all('2'), { coefficients: { PONCTUALITE: 1 } }, {}, { coefficients: { ...all(1).coefficients, INCONNU: 3 } },
    ];
    for (const body of bad) assert.equal((await api('PUT', '/settings/ratingCoefficients', { token: admin, body })).status, 400, JSON.stringify(body));
    const saved = ok(await api('PUT', '/settings/ratingCoefficients', { token: admin, body: { coefficients: { PONCTUALITE: 2, CONDUITE_ECO: 1.5, TEMPS_TRAVAIL: 2, TEMPS_CONDUITE: 2, COMMUNICATION_CLIENT: 1, RELATION_ENTREPRISE: 0.5 } } }));
    assert.equal(saved.CONDUITE_ECO, 1.5);
    assert.deepEqual(ok(await api('GET', '/ratings/coefficients', { token: rh })), saved);
    const trace = await prisma.auditLog.findFirst({ where: { entity: 'AppSetting', entityId: 'ratingCoefficients' }, orderBy: { createdAt: 'desc' } });
    assert.ok(trace, 'réglage écrit dans le journal');
  });

  test('saisie : six critères obligatoires, validation, note globale pondérée, mois futur refusé', async () => {
    const id = drivers.martin;
    const url = (m) => `/ratings/drivers/${id}/${m}`;
    const put = (m, scores, token = rh) => api('PUT', url(m), { token, body: { scores } });
    const good = entries([8, 7, 9, 6, 8, 10]);
    assert.equal((await put(month(), good.slice(0, 5))).status, 400, 'cinq critères');
    assert.equal((await put(month(), [...good.slice(0, 5), { ...good[0] }])).status, 400, 'un critère en double');
    assert.equal((await put(month(), good.map((s, i) => (i === 2 ? { ...s, score: 10.5 } : s)))).status, 400, 'au-delà de 10');
    assert.equal((await put(month(), good.map((s, i) => (i === 2 ? { ...s, score: -1 } : s)))).status, 400);
    assert.equal((await put(month(), good.map((s, i) => (i === 2 ? { ...s, score: 7.25 } : s)))).status, 400, 'au dixième près');
    assert.equal((await put(month(), good.map((s, i) => (i === 2 ? { ...s, score: 'huit' } : s)))).status, 400);
    assert.equal((await put(month(), good.map((s, i) => (i === 2 ? { ...s, criterion: 'HUMEUR' } : s)))).status, 400);
    assert.equal((await put(month(), good.map((s, i) => (i === 2 ? { ...s, comment: 'x'.repeat(301) } : s)))).status, 400);
    assert.equal((await put(month(1), good)).status, 400, 'mois à venir');
    assert.equal((await put('2026-13', good)).status, 400);
    assert.equal((await put('décembre', good)).status, 400);
    assert.equal((await api('PUT', `/ratings/drivers/00000000-0000-4000-8000-000000000999/${month()}`, { token: rh, body: { scores: good } })).status, 404);
    assert.equal((await api('PUT', url(month()), { token: rh, body: {} })).status, 400);

    // Coefficients 2 / 1,5 / 2 / 2 / 1 / 0,5 : (16 + 10,5 + 18 + 12 + 8 + 5) / 9 = 69,5 / 9 = 7,72 -> 7,7
    const saved = ok(await put(month(-1), entries([8, 7, 9, 6, 8, 10], secret)));
    assert.equal(saved.globalScore, 7.7);
    assert.equal(saved.month, month(-1));
    assert.deepEqual(saved.scores.map((s) => s.criterion), CRITERIA, 'dans l\'ordre des critères');
    assert.deepEqual(saved.scores.map((s) => s.coefficient), [2, 1.5, 2, 2, 1, 0.5], 'coefficients copiés sur chaque critère');
    assert.equal(saved.scores[0].comment, secret);
    assert.equal(saved.ratedBy.firstName, 'Julie');
    assert.equal(typeof saved.globalScore, 'number');
    assert.equal(await prisma.monthlyRating.count({ where: { driverId: id } }), 1);
    const trace = await prisma.auditLog.findMany({ where: { entity: 'MonthlyRating', entityId: saved.id } });
    assert.deepEqual(trace.map((t) => t.action), ['CREATE']);
  });

  test('correction : une seule note par conducteur et par mois, journal avant / après, coefficients gardés, recalcul explicite', async () => {
    const id = drivers.martin;
    const url = `/ratings/drivers/${id}/${month(-1)}`;
    const before = (await prisma.monthlyRating.findFirstOrThrow({ where: { driverId: id } }));
    // Les coefficients changent : la note déjà saisie ne bouge pas...
    ok(await api('PUT', '/settings/ratingCoefficients', { token: admin, body: { coefficients: Object.fromEntries(CRITERIA.map((c) => [c, 1])) } }));
    const history = ok(await api('GET', `/ratings/drivers/${id}`, { token: rh }));
    assert.equal(history.series.find((s) => s.month === month(-1)).rating.globalScore, 7.7);
    // ... et sa correction GARDE les coefficients de sa saisie (2 / 1,5 / 2 / 2 / 1 / 0,5) : (18 + 10,5 + 18 + 12 + 8 + 5) / 9 = 71,5 / 9 = 7,94
    const fixed = ok(await api('PUT', url, { token: admin, body: { scores: entries([9, 7, 9, 6, 8, 10]) } }));
    assert.equal(fixed.id, before.id, 'même note, pas de doublon');
    assert.equal(fixed.globalScore, 7.9, '71,5 / 9');
    assert.deepEqual(fixed.scores.map((s) => s.coefficient), [2, 1.5, 2, 2, 1, 0.5], 'coefficients d\'origine conservés');
    assert.equal(fixed.scores[0].comment, null, 'le commentaire effacé reste effacé');
    assert.ok(fixed.ratedBy.firstName, 'saisi par l\'administrateur');
    assert.equal(await prisma.monthlyRating.count({ where: { driverId: id } }), 1);
    assert.equal(await prisma.monthlyRatingScore.count({ where: { ratingId: before.id } }), 6);
    // Une note nouvelle, elle, reçoit les coefficients en vigueur (ici 1 partout)
    const other = ok(await api('PUT', `/ratings/drivers/${id}/${month(-5)}`, { token: rh, body: { scores: entries([5, 5, 5, 5, 5, 5]) } }));
    assert.ok(other.scores.every((s) => s.coefficient === 1));
    ok(await api('DELETE', `/ratings/drivers/${id}/${month(-5)}`, { token: rh }));

    // Recalcul explicite avec les coefficients actuels : tout à 1, donc 49 / 6 = 8,2
    const trace1 = await prisma.auditLog.count({ where: { entity: 'MonthlyRating', entityId: before.id } });
    const recalculated = ok(await api('POST', `${url}/recalculate`, { token: rh }));
    assert.equal(recalculated.globalScore, 8.2);
    assert.ok(recalculated.scores.every((s) => s.coefficient === 1));
    assert.deepEqual(recalculated.scores.map((s) => s.score), [9, 7, 9, 6, 8, 10], 'les notes ne changent pas');
    const trace = await prisma.auditLog.findMany({ where: { entity: 'MonthlyRating', entityId: before.id }, orderBy: { createdAt: 'asc' } });
    assert.equal(trace.length, trace1 + 1);
    assert.deepEqual(trace.map((t) => t.action), ['CREATE', 'UPDATE', 'UPDATE']);
    assert.equal(trace[2].before.globalScore, 7.9);
    assert.equal(trace[2].after.globalScore, 8.2);
    assert.equal(trace[2].after.recalculated, true, 'tracé comme un recalcul');
    assert.equal(trace[1].after.recalculated, undefined);
    // Déjà à jour : rien à faire (409, pas de ligne de journal en plus) ; pas de note : 404
    assert.equal((await api('POST', `${url}/recalculate`, { token: rh })).status, 409);
    assert.equal((await api('POST', `/ratings/drivers/${id}/${month(-7)}/recalculate`, { token: rh })).status, 404);
    assert.equal(await prisma.auditLog.count({ where: { entity: 'MonthlyRating', entityId: before.id } }), trace.length);
    for (const token of [exploitation, parc, compta, martin]) assert.equal((await api('POST', `${url}/recalculate`, { token })).status, 403);
    // Remettre les coefficients pondérés pour la suite
    ok(await api('PUT', '/settings/ratingCoefficients', { token: admin, body: { coefficients: { PONCTUALITE: 2, CONDUITE_ECO: 1, TEMPS_TRAVAIL: 2, TEMPS_CONDUITE: 1, COMMUNICATION_CLIENT: 1, RELATION_ENTREPRISE: 1 } } }));
  });

  test('mois : tous les conducteurs, note du mois, mois précédent, moyenne ; historique sur 12 mois', async () => {
    const [martin_, petit_, garcia] = [drivers.martin, drivers.petit, drivers.garcia];
    ok(await api('PUT', `/ratings/drivers/${petit_}/${month(-1)}`, { token: rh, body: { scores: entries([6, 6, 6, 6, 6, 6]) } }));
    ok(await api('PUT', `/ratings/drivers/${petit_}/${month(0)}`, { token: rh, body: { scores: entries([8, 8, 8, 8, 8, 8]) } }));
    ok(await api('PUT', `/ratings/drivers/${petit_}/${month(-11)}`, { token: rh, body: { scores: entries([5, 5, 5, 5, 5, 5]) } }));
    ok(await api('PUT', `/ratings/drivers/${petit_}/${month(-14)}`, { token: rh, body: { scores: entries([1, 1, 1, 1, 1, 1]) } }));

    const now = ok(await api('GET', `/ratings/month/${month()}`, { token: rh }));
    assert.equal(now.month, month());
    const rowOf = (name) => now.items.find((i) => i.driver.id === name);
    assert.equal(rowOf(petit_).rating.globalScore, 8);
    assert.equal(rowOf(petit_).previous, 6, 'mois précédent');
    assert.equal(rowOf(martin_).rating, null, 'à noter');
    assert.equal(rowOf(martin_).previous, 8.2);
    assert.equal(rowOf(garcia).rating, null);
    assert.ok(now.summary.drivers >= 5);
    assert.ok(now.summary.rated >= 1);
    assert.deepEqual(now.coefficients, ok(await api('GET', '/ratings/coefficients', { token: rh })));
    const lastMonth = ok(await api('GET', `/ratings/month/${month(-1)}`, { token: admin }));
    const given = lastMonth.items.flatMap((i) => i.rating?.globalScore ?? []);
    assert.equal(lastMonth.summary.rated, given.length);
    assert.ok(given.includes(8.2) && given.includes(6));
    assert.equal(lastMonth.summary.average, Math.round((given.reduce((a, b) => a + b, 0) / given.length) * 10) / 10, 'moyenne du mois');
    // Un conducteur sorti n'est plus à noter, sauf s'il a une note ce mois-là
    const status = (await prisma.driver.findUniqueOrThrow({ where: { id: garcia } })).status;
    await prisma.driver.update({ where: { id: garcia }, data: { status: 'LEFT' } });
    try {
      assert.ok(!ok(await api('GET', `/ratings/month/${month()}`, { token: rh })).items.some((i) => i.driver.id === garcia));
      ok(await api('PUT', `/ratings/drivers/${garcia}/${month(-2)}`, { token: rh, body: { scores: entries([7, 7, 7, 7, 7, 7]) } }));
      assert.ok(ok(await api('GET', `/ratings/month/${month(-2)}`, { token: rh })).items.some((i) => i.driver.id === garcia && i.rating));
    } finally {
      await prisma.driver.update({ where: { id: garcia }, data: { status } });
    }

    // Historique : 12 mois jusqu'au mois courant, un mois sans note vaut null, rien au-delà de la fenêtre
    const history = ok(await api('GET', `/ratings/drivers/${petit_}`, { token: rh }));
    assert.equal(history.series.length, 12);
    assert.equal(history.series[0].month, month(-11));
    assert.equal(history.series[11].month, month(0));
    assert.deepEqual(history.series.filter((s) => s.rating).map((s) => s.rating.globalScore), [5, 6, 8], '-14 mois hors fenêtre');
    assert.equal(history.average, 6.3, '(5 + 6 + 8) / 3');
    assert.equal(history.driver.id, petit_);
    assert.equal(ok(await api('GET', `/ratings/drivers/${petit_}?months=36`, { token: rh })).series.length, 36);
    assert.equal(ok(await api('GET', `/ratings/drivers/${petit_}?months=36`, { token: rh })).average, 5, 'sur 36 mois : (1 + 5 + 6 + 8) / 4');
    for (const bad of ['0', '37', 'x']) assert.equal((await api('GET', `/ratings/drivers/${petit_}?months=${bad}`, { token: rh })).status, 400);
    assert.equal((await api('GET', '/ratings/drivers/00000000-0000-4000-8000-000000000999', { token: rh })).status, 404);
    assert.equal((await api('GET', '/ratings/month/2026-99', { token: rh })).status, 400);
  });

  test('suppression d\'une note saisie par erreur : journal, puis 404', async () => {
    const id = drivers.petit;
    const url = `/ratings/drivers/${id}/${month(-11)}`;
    const row = await prisma.monthlyRating.findFirstOrThrow({ where: { driverId: id, month: new Date(`${month(-11)}-01T00:00:00Z`) } });
    assert.deepEqual(ok(await api('DELETE', url, { token: rh })), { deleted: true });
    assert.equal(await prisma.monthlyRatingScore.count({ where: { ratingId: row.id } }), 0, 'critères effacés avec la note');
    const trace = await prisma.auditLog.findMany({ where: { entity: 'MonthlyRating', entityId: row.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(trace.map((t) => t.action), ['CREATE', 'DELETE']);
    assert.equal(trace[1].before.globalScore, 5, 'la note effacée reste lisible dans le journal');
    assert.equal((await api('DELETE', url, { token: rh })).status, 404);
  });

  test('le conducteur ne voit jamais une note, et aucune autre réponse de l\'API n\'en contient', async () => {
    const id = drivers.martin;
    assert.ok(await prisma.monthlyRating.count({ where: { driverId: id } }), 'une note existe bien pour ce conducteur');
    const forbidden = [secret, 'globalScore', 'MonthlyRating', 'ratedBy'];
    const reads = [
      [martin, '/me/profile'], [martin, '/me/messages'], [martin, '/me/messages/received'], [martin, '/me/alerts'], [martin, '/me/missions'], [martin, '/me/leaves'],
      [martin, '/me/assignment'], [martin, '/me/documents'], [martin, '/me/expenses'], [martin, '/me/devices'],
      [petit, '/me/profile'],
      [exploitation, `/drivers/${id}`], [exploitation, '/drivers?pageSize=200'], [exploitation, '/messages'],
      [rh, `/drivers/${id}`], [rh, '/drivers?pageSize=200'], [rh, '/driver-documents/expiring'], [rh, `/appointments?driverId=${id}`], [rh, `/warnings?driverId=${id}`],
      [parc, '/trucks'], [compta, '/clients'], [admin, '/alerts'], [admin, '/settings'], [admin, `/drivers/${id}`],
    ];
    for (const [token, path] of reads) {
      const response = await api('GET', path, { token });
      if (response.status === 404) continue; // route que ce rôle n'a pas : rien à fuir
      assert.ok([200, 403].includes(response.status), `${path} : ${response.status}`);
      const text = JSON.stringify(response.body);
      for (const word of forbidden) assert.ok(!text.includes(word), `${path} ne doit pas contenir « ${word} »`);
    }
    // Les routes de notation ne répondent pas au conducteur, même en essayant autre chose que GET
    for (const method of ['GET', 'PUT', 'POST', 'PATCH', 'DELETE']) {
      const status = (await api(method, `/ratings/drivers/${id}/${month(-1)}`, { token: martin, body: method === 'GET' ? undefined : {} })).status;
      assert.ok([403, 404].includes(status), `${method} : ${status}`);
    }
  });
});
