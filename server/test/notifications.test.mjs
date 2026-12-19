// Centre de notifications : état « lu » et « supprimé » propre à chaque utilisateur.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { PASSWORD, api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

describe('centre de notifications', () => {
  let exploitation, rh, parc, compta, admin, driver, driverId;
  const mark = `Notif ${run}`;
  const made = {};

  /** Les alertes de ce test, vues par un utilisateur (les autres alertes de la base sont ignorées). */
  const mine = async (token, query = '') => {
    const { items } = ok(await api('GET', `/alerts?pageSize=200${query}`, { token }));
    return items.filter((a) => a.title.startsWith(mark));
  };
  const unread = async (token) => (await mine(token, '&unread=true')).length;
  const center = async (token) => (await mine(token, '&center=true')).map((a) => a.title.slice(mark.length + 1));
  const create = (name, data = {}) =>
    prisma.alert.create({ data: { type: 'DRIVER_DOCUMENT', title: `${mark} ${name}`, driverId, dedupeKey: `${mark}:${name}`, ...data } });

  before(async () => {
    await startApi();
    const token = async (name) => (await login(`${name}@convoi.example`)).accessToken;
    [exploitation, rh, parc, compta, admin] = [await token('exploitation'), await token('rh'), await token('parc'), await token('compta'), await token('admin')];
    const email = `notif.${run}@convoi.example`;
    const created = ok(await api('POST', '/drivers', { token: exploitation, body: { email, firstName: 'Test', lastName: 'Notifications' } }), 201);
    driverId = created.driver.id;
    await api('POST', '/auth/activate', { body: { email, code: created.activationCode, password: PASSWORD } });
    driver = (await login(email, { device: device(`notif-${run}`) })).accessToken;

    // Trois alertes de document (exploitation et RH les voient), une de parc (invisible pour RH), un SOS ouvert
    for (const name of ['doc A', 'doc B', 'doc C']) made[name] = await create(name);
    made.parc = await create('parc', { type: 'VEHICLE_DOCUMENT', driverId: null });
    made.sos = await create('sos', { type: 'SOS', sosNature: 'ACCIDENT', latitude: 45.7, longitude: 5.1 });
  });
  after(stopApi);

  test('droits : chacun ne touche qu’aux alertes de son rôle, le conducteur à aucune, la compta aux seules fins de contrat', async () => {
    // RH ne voit pas les alertes du parc : ni lecture, ni suppression
    assert.equal((await api('POST', `/alerts/${made.parc.id}/read`, { token: rh })).status, 403);
    assert.equal((await api('DELETE', `/alerts/${made.parc.id}`, { token: rh })).status, 403);
    assert.equal((await api('POST', `/alerts/${made.sos.id}/read`, { token: rh })).status, 403, 'le SOS est vu par l’exploitation, pas par la RH');
    assert.equal((await api('POST', '/alerts/00000000-0000-4000-8000-000000000000/read', { token: rh })).status, 404);
    for (const token of [driver, compta]) {
      assert.equal((await api('POST', `/alerts/${made['doc A'].id}/read`, { token })).status, 403);
      assert.equal((await api('DELETE', `/alerts/${made['doc A'].id}`, { token })).status, 403);
    }
    assert.equal((await api('POST', '/alerts/read-all', { token: driver })).status, 403);
    assert.equal((await api('DELETE', '/alerts?read=true', { token: driver })).status, 403);
    // La compta ne voit que les fins de contrat LLD / LOA : « tout lire » ne touche qu'à celles-ci
    assert.equal((await api('POST', '/alerts/read-all', { token: compta })).status, 200);
    assert.equal(await prisma.alertUserState.count({ where: { user: { role: 'COMPTA' }, alert: { type: { not: 'LEASE_END' } } } }), 0);
    assert.equal((await api('POST', `/alerts/${made['doc A'].id}/read`, {})).status, 401, 'sans connexion');
    assert.equal(await prisma.alertUserState.count({ where: { alertId: { in: [made.parc.id, made.sos.id] }, user: { role: { in: ['RH', 'COMPTA', 'CONDUCTEUR'] } } } }), 0);
  });

  test('compteur : lire une alerte le fait baisser chez soi seulement', async () => {
    assert.deepEqual([await unread(exploitation), await unread(rh), await unread(parc)], [5, 3, 1]);
    const read = ok(await api('POST', `/alerts/${made['doc A'].id}/read`, { token: exploitation }));
    assert.ok(read.readAt);
    assert.deepEqual([await unread(exploitation), await unread(rh)], [4, 3], 'la RH garde la sienne non lue');

    const seen = (await mine(exploitation)).find((a) => a.id === made['doc A'].id);
    const other = (await mine(rh)).find((a) => a.id === made['doc A'].id);
    assert.ok(seen.readAt, 'l’alerte porte l’heure de lecture de son lecteur');
    assert.equal(other.readAt, null);
    // Relire ne change rien (l'heure de la première lecture reste)
    assert.equal(ok(await api('POST', `/alerts/${made['doc A'].id}/read`, { token: exploitation })).readAt, read.readAt);
    assert.equal(await unread(exploitation), 4);
    // Le compteur renvoie le total filtré : la cloche n'a pas besoin de la liste
    assert.equal(ok(await api('GET', '/alerts?unread=true&pageSize=1', { token: exploitation })).total >= 4, true);
    // L'alerte lue reste dans la liste (« Toutes »)
    assert.equal((await center(exploitation)).includes('doc A'), true);
  });

  test('suppression : l’alerte disparaît chez soi, pas chez l’autre', async () => {
    assert.equal((await api('DELETE', `/alerts/${made['doc A'].id}`, { token: exploitation })).status, 204);
    assert.equal((await center(exploitation)).includes('doc A'), false);
    assert.equal((await center(rh)).includes('doc A'), true, 'toujours là pour la RH');
    assert.equal((await center(admin)).includes('doc A'), true);
    // Supprimer deux fois est sans effet
    assert.equal((await api('DELETE', `/alerts/${made['doc A'].id}`, { token: exploitation })).status, 204);
    // L'alerte elle-même est intacte, ouverte, et les autres pages de travail la voient toujours
    assert.equal((await prisma.alert.findUniqueOrThrow({ where: { id: made['doc A'].id } })).status, 'OPEN');
    assert.equal((await mine(exploitation)).some((a) => a.id === made['doc A'].id), true, 'la liste de travail n’est pas filtrée');

    // Une alerte masquée non lue ne compte plus
    assert.equal((await api('DELETE', `/alerts/${made['doc B'].id}`, { token: rh })).status, 204);
    assert.deepEqual([await unread(rh), await unread(exploitation)], [2, 4]);

    // Journal : une trace par suppression, sans position GPS
    const logs = await prisma.auditLog.findMany({ where: { entity: 'AlertUserState', entityId: made['doc A'].id } });
    assert.equal(logs.length, 1, 'le second appel n’écrit rien');
    assert.equal(logs[0].action, 'DELETE');
    assert.doesNotMatch(JSON.stringify(logs), /latitude|longitude/, 'aucune position dans l’audit');
  });

  test('SOS non traité : impossible à supprimer, même lu ; possible une fois clos', async () => {
    ok(await api('POST', `/alerts/${made.sos.id}/read`, { token: exploitation }));
    const refused = await api('DELETE', `/alerts/${made.sos.id}`, { token: exploitation });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    ok(await api('POST', `/alerts/${made.sos.id}/take`, { token: exploitation }));
    assert.equal((await api('DELETE', `/alerts/${made.sos.id}`, { token: exploitation })).status, 409, 'pris en charge n’est pas traité');
    assert.equal((await center(exploitation)).includes('sos'), true);
    assert.equal(await prisma.alertUserState.count({ where: { alertId: made.sos.id, hiddenAt: { not: null } } }), 0);

    // « Supprimer les lues » épargne aussi le SOS ouvert
    ok(await api('DELETE', '/alerts?read=true', { token: exploitation }));
    assert.equal((await center(exploitation)).includes('sos'), true);

    ok(await api('POST', `/alerts/${made.sos.id}/close`, { token: exploitation, body: { note: 'Traité' } }));
    assert.equal((await api('DELETE', `/alerts/${made.sos.id}`, { token: exploitation })).status, 204);
  });

  test('« Tout marquer comme lu » ne touche qu’à la lecture, chez soi et dans son rôle', async () => {
    const count = ok(await api('POST', '/alerts/read-all', { token: rh })).count;
    assert.ok(count >= 1);
    assert.equal(await unread(rh), 0);
    assert.equal(await unread(exploitation), 3, 'l’exploitation garde ses non lues (B, C et le parc)… hors SOS clos');
    // L'alerte masquée par la RH n'est pas réaffichée, et rien n'a été masqué en plus
    assert.equal((await center(rh)).includes('doc B'), false);
    const states = await prisma.alertUserState.findMany({ where: { user: { email: 'rh@convoi.example' }, alertId: { in: Object.values(made).map((a) => a.id) } } });
    assert.ok(states.every((s) => s.readAt));
    assert.deepEqual(states.filter((s) => s.hiddenAt).map((s) => s.alertId), [made['doc B'].id]);
    // L'alerte du parc, invisible pour la RH, n'a pas reçu d'état de la RH
    assert.equal(states.some((s) => s.alertId === made.parc.id), false);
    // Rappeler la route ne change rien
    assert.equal(ok(await api('POST', '/alerts/read-all', { token: rh })).count, 0);
  });

  test('« Supprimer les lues » : seulement les siennes, lues, jamais celles de l’autre', async () => {
    // Exploitation : doc B non lue → reste ; elle lit C puis supprime les lues
    ok(await api('POST', `/alerts/${made['doc C'].id}/read`, { token: exploitation }));
    const missing = await api('DELETE', '/alerts', { token: exploitation });
    assert.equal(missing.status, 400, 'garde-fou : read=true obligatoire');
    const done = ok(await api('DELETE', '/alerts?read=true', { token: exploitation }));
    assert.equal(done.count, 1, 'seule doc C : doc A est déjà masquée, doc B n’est pas lue');
    assert.deepEqual((await center(exploitation)).sort(), ['doc B', 'parc']);
    // La RH, qui avait tout lu, voit toujours doc C (son état à elle)
    assert.equal((await center(rh)).includes('doc C'), true);
    const log = await prisma.auditLog.findFirst({ where: { entity: 'AlertUserState', entityId: null, action: 'DELETE' }, orderBy: { createdAt: 'desc' } });
    assert.deepEqual(log.after.alertIds, [made['doc C'].id]);
    // Sans rien à supprimer
    assert.equal(ok(await api('DELETE', '/alerts?read=true', { token: exploitation })).count, 0);
  });

  test('une alerte rouverte par le système redevient non lue et visible pour tous', async () => {
    // Un document qui expire dans 5 jours : alerte ouverte, lue et masquée par la RH et par l'exploitation
    const day = (n) => addDays(today(), n).toISOString().slice(0, 10);
    const form = new FormData();
    form.append('type', 'CARTE_CONDUCTEUR');
    form.append('expiresAt', day(5));
    const document = ok(await api('POST', `/drivers/${driverId}/documents`, { token: rh, form }), 201);
    const alert = (await prisma.alert.findMany({ where: { driverDocumentId: document.id } }))[0];
    assert.ok(alert, 'alerte d’échéance créée');
    for (const token of [rh, exploitation]) {
      ok(await api('POST', `/alerts/${alert.id}/read`, { token }));
      assert.equal((await api('DELETE', `/alerts/${alert.id}`, { token })).status, 204);
    }
    assert.equal(await prisma.alertUserState.count({ where: { alertId: alert.id } }), 2);

    // Clôturée sans personne derrière, puis rouverte au prochain contrôle d'échéances
    await prisma.alert.update({ where: { id: alert.id }, data: { status: 'CLOSED', closedAt: new Date() } });
    const other = new FormData();
    other.append('type', 'VISITE_MEDICALE');
    other.append('expiresAt', day(300));
    ok(await api('POST', `/drivers/${driverId}/documents`, { token: rh, form: other }), 201); // déclenche le contrôle

    assert.equal((await prisma.alert.findUniqueOrThrow({ where: { id: alert.id } })).status, 'OPEN');
    assert.equal(await prisma.alertUserState.count({ where: { alertId: alert.id } }), 0, 'lectures et masquages remis à zéro');
    for (const token of [rh, exploitation]) {
      const { items } = ok(await api('GET', `/alerts?pageSize=200&center=true&unread=true&driverId=${driverId}`, { token }));
      const seen = items.find((a) => a.id === alert.id);
      assert.ok(seen, 'visible et non lue chez tous');
      assert.equal(seen.readAt, null);
    }
  });
});
