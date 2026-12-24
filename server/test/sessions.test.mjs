// Sessions : jeton de renouvellement à usage unique, réponse perdue, deux onglets, jeton volé, déconnexion.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { api, device, login, prisma, startApi, stopApi } from './helpers.mjs';

const EMAIL = 'compta@convoi.example';
const renew = (refreshToken) => api('POST', '/auth/refresh', { body: { refreshToken } });
const works = async ({ accessToken }) => (await api('GET', '/auth/me', { token: accessToken })).status === 200;
const newest = async (email) => prisma.session.findFirstOrThrow({ where: { user: { email } }, orderBy: { createdAt: 'desc' } });
/** Le dernier renouvellement date d'une heure : la minute de tolérance entre onglets est passée. */
const age = async (email) => prisma.session.update({ where: { id: (await newest(email)).id }, data: { rotatedAt: new Date(Date.now() - 3_600_000) } });

before(startApi);
after(stopApi);

describe('jeton de renouvellement', () => {
  test('il change à chaque usage, et la session continue avec le nouveau', async () => {
    let tokens = await login(EMAIL);
    for (let i = 0; i < 3; i++) {
      const next = await renew(tokens.refreshToken);
      assert.equal(next.status, 200);
      assert.notEqual(next.body.refreshToken, tokens.refreshToken);
      assert.ok(await works(next.body));
      tokens = next.body;
    }
    const session = await newest(EMAIL);
    assert.ok(![session.tokenHash, session.previousHash].some((hash) => hash === tokens.refreshToken || hash.length !== 64), 'seulement des empreintes en base');
    assert.ok(session.expiresAt > new Date(Date.now() + 29 * 86_400_000), 'trente jours après le dernier usage');
  });

  test('deux onglets renouvellent en même temps : les deux continuent, un seul jeton est distribué', async () => {
    const { refreshToken } = await login(EMAIL);
    const answers = await Promise.all([renew(refreshToken), renew(refreshToken), renew(refreshToken)]);
    assert.deepEqual(answers.map((a) => a.status), [200, 200, 200]);
    const given = answers.flatMap((a) => a.body.refreshToken ?? []);
    assert.equal(given.length, 1);
    for (const { body } of answers) assert.ok(await works(body));
    assert.equal((await renew(given[0])).status, 200);
  });

  test('réponse perdue dans une zone sans réseau : l’ancien jeton marche encore, même une heure après', async () => {
    const { refreshToken } = await login(EMAIL);
    assert.equal((await renew(refreshToken)).status, 200); // le client ne reçoit jamais cette réponse
    const soon = await renew(refreshToken);
    assert.deepEqual([soon.status, soon.body.refreshToken], [200, undefined], 'dans la minute : de quoi travailler, sans nouveau jeton');
    assert.ok(await works(soon.body));
    await age(EMAIL);
    const later = await renew(refreshToken);
    assert.equal(later.status, 200);
    assert.ok(await works({ accessToken: later.body.accessToken }));
    assert.equal((await renew(later.body.refreshToken)).status, 200);
  });

  test('jeton volé : l’ancien, présenté après que le nouveau a servi, ferme la session et laisse une trace', async () => {
    const { refreshToken: stolen } = await login(EMAIL);
    const mine = (await renew(stolen)).body;
    assert.ok(await works(mine));
    await age(EMAIL);
    const { id, userId } = await newest(EMAIL);
    assert.equal((await renew(stolen)).status, 401);
    assert.equal(await works(mine), false, 'la session entière est fermée');
    assert.equal((await renew(mine.refreshToken)).status, 401);
    assert.equal(await prisma.session.count({ where: { id } }), 0);
    assert.equal(await prisma.auditLog.count({ where: { action: 'REVOKE', entity: 'Session', entityId: userId } }), 1);
  });

  test('jeton d’accès présenté comme jeton de renouvellement, jeton inventé : refusés', async () => {
    const { accessToken, refreshToken } = await login(EMAIL);
    assert.equal((await renew(accessToken)).status, 401);
    assert.equal((await api('GET', '/auth/me', { token: refreshToken })).status, 401);
    assert.equal((await renew(`${refreshToken.slice(0, -4)}AAAA`)).status, 401);
  });
});

describe('fermer une session', () => {
  test('bureau : « Se déconnecter » ferme toutes les sessions du compte, pas celles des autres', async () => {
    const [here, elsewhere, other] = [await login(EMAIL), await login(EMAIL), await login('rh@convoi.example')];
    assert.ok(await works(elsewhere), 'deux navigateurs à la fois');
    assert.equal((await api('POST', '/auth/logout', { token: here.accessToken })).status, 204);
    assert.deepEqual([await works(here), await works(elsewhere), await works(other)], [false, false, true]);
    assert.equal((await renew(elsewhere.refreshToken)).status, 401);
  });

  test('conducteur : une session par appareil, les autres appareils continuent', async () => {
    const [tablet, phone] = [device('tablette'), device('telephone')];
    const first = await login('m.martin@convoi.example', { device: tablet });
    const second = await login('m.martin@convoi.example', { device: phone });
    const again = await login('m.martin@convoi.example', { device: tablet });
    assert.deepEqual([await works(first), await works(second), await works(again)], [false, true, true], 'une nouvelle connexion remplace celle du même appareil');
    assert.equal((await api('POST', '/auth/logout', { token: again.accessToken })).status, 204);
    assert.deepEqual([await works(again), await works(second)], [false, true]);
  });

  test('session dépassée : refusée, puis effacée à la connexion suivante', async () => {
    const { accessToken } = await login(EMAIL);
    const { id } = await newest(EMAIL);
    await prisma.session.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await login(EMAIL);
    assert.equal(await prisma.session.count({ where: { id } }), 0);
    assert.equal(await works({ accessToken }), false);
  });
});
