// Statut des documents et alertes d'expiration.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, today } from '../dist/common/dates.js';
import { alertThreshold, expiryStatus } from '../dist/common/expiry.js';
import { PASSWORD, api, device, login, run, startApi, stopApi } from './helpers.mjs';

describe('calcul des échéances', () => {
  const ref = new Date('2026-06-15T00:00:00Z');

  test('statut d’un document aux limites', () => {
    const status = (days) => expiryStatus(addDays(ref, days), undefined, ref).status;
    assert.deepEqual([-1, 0, 90, 91].map(status), ['EXPIRED', 'EXPIRING', 'EXPIRING', 'VALID']);
    assert.equal(expiryStatus(null).status, 'NO_EXPIRY');
  });

  test('paliers J-90, J-60, J-30, J-7 et jour J', () => {
    const days = [91, 90, 61, 60, 31, 30, 8, 7, 1, 0, -40];
    assert.deepEqual(days.map((d) => alertThreshold(d)), [null, 90, 90, 60, 60, 30, 30, 7, 7, 0, 0]);
  });
});

describe('alertes d’expiration', () => {
  const email = `alerte.${run}@convoi.example`;
  const day = (days) => addDays(today(), days).toISOString().slice(0, 10);
  const pdf = () => new Blob(['%PDF-1.4\n% document de test\n'], { type: 'application/pdf' });
  let rh, parc, driverId, driver;
  const ids = {};

  const form = (fields, file) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.append(key, value);
    if (file) data.append('file', file, 'copie numérisée.pdf');
    return data;
  };
  const addDocument = async (type, expiresAt, file) => {
    const res = await api('POST', `/drivers/${driverId}/documents`, { token: rh, form: form({ type, expiresAt }, file) });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body;
  };
  const openAlerts = async () => (await api('GET', `/alerts?driverId=${driverId}`, { token: rh })).body.items;
  const alertsOf = async (documentId) => (await openAlerts()).filter((a) => a.driverDocumentId === documentId);

  before(async () => {
    await startApi();
    rh = (await login('rh@convoi.example')).accessToken;
    parc = (await login('parc@convoi.example')).accessToken;
    const created = await api('POST', '/drivers', { token: rh, body: { email, firstName: 'Test', lastName: 'Alertes' } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    driverId = created.body.driver.id;
    await api('POST', '/auth/activate', { body: { email, code: created.body.activationCode, password: PASSWORD } });
    driver = (await login(email, { device: device() })).accessToken;
  });
  after(stopApi);

  test('le statut et le palier suivent l’échéance', async () => {
    const valid = await addDocument('PERMIS_CE', day(400));
    const soon = await addDocument('CARTE_CONDUCTEUR', day(45));
    const expired = await addDocument('VISITE_MEDICALE', day(-3));
    Object.assign(ids, { soon: soon.id, expired: expired.id });

    assert.deepEqual([valid.status, soon.status, expired.status], ['VALID', 'EXPIRING', 'EXPIRED']);
    assert.equal((await alertsOf(valid.id)).length, 0);
    assert.equal((await alertsOf(soon.id))[0].thresholdDays, 60);
    const [late] = await alertsOf(expired.id);
    assert.deepEqual([late.thresholdDays, late.daysLeft], [0, -3]);
  });

  test('un nouveau palier remplace l’alerte précédente', async () => {
    const res = await api('PATCH', `/driver-documents/${ids.soon}`, { token: rh, form: form({ expiresAt: day(5) }) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const alerts = await alertsOf(ids.soon);
    assert.deepEqual(alerts.map((a) => a.thresholdDays), [7]);
  });

  test('un renouvellement archive l’ancien document et ferme son alerte', async () => {
    const renewed = await addDocument('CARTE_CONDUCTEUR', day(700));
    assert.equal(renewed.status, 'VALID');
    assert.equal((await alertsOf(ids.soon)).length, 0);
    const current = (await api('GET', `/drivers/${driverId}/documents`, { token: rh })).body;
    assert.deepEqual(current.filter((d) => d.type === 'CARTE_CONDUCTEUR').map((d) => d.id), [renewed.id]);
  });

  test('une alerte close par une personne ne revient pas', async () => {
    const [alert] = await alertsOf(ids.expired);
    const closed = await api('POST', `/alerts/${alert.id}/close`, { token: rh, body: { note: 'RDV pris' } });
    assert.equal(closed.status, 200);
    await addDocument('FCO', day(800)); // provoque un nouveau calcul
    assert.equal((await alertsOf(ids.expired)).length, 0);
  });

  test('copie numérisée : réservée au bureau autorisé et à son propriétaire', async () => {
    const { fileId } = await addDocument('FIMO_CQC', day(20), pdf());
    const other = (await login('m.martin@convoi.example', { device: device() })).accessToken;
    const read = async (token) => (await api('GET', `/files/${fileId}`, { token })).status;
    assert.deepEqual(await Promise.all([rh, driver, other, parc].map(read)), [200, 200, 403, 403]);

    const bad = form({ type: 'AUTRE' }, new Blob(['<script>'], { type: 'application/pdf' }));
    assert.equal((await api('POST', `/drivers/${driverId}/documents`, { token: rh, form: bad })).status, 400);
  });

  test('le conducteur ne voit que ses alertes', async () => {
    const mine = await api('GET', '/me/alerts', { token: driver });
    assert.equal(mine.status, 200);
    assert.ok(mine.body.length > 0 && mine.body.every((a) => a.driverId === driverId));
    assert.equal((await api('GET', '/alerts', { token: driver })).status, 403);
  });

  test('document de camion : alerte visible du parc, pas de la RH', async () => {
    const code = `T-${String(run).slice(-8)}`;
    const truck = await api('POST', '/trucks', { token: parc, body: { code, plate: code, brand: 'DAF', model: 'XF' } });
    assert.equal(truck.status, 201, JSON.stringify(truck.body));
    const doc = await api('POST', `/trucks/${truck.body.id}/documents`, {
      token: parc,
      form: form({ type: 'CONTROLE_TECHNIQUE', expiresAt: day(5) }),
    });
    assert.equal(doc.status, 201, JSON.stringify(doc.body));

    const seen = async (token) => (await api('GET', `/alerts?truckId=${truck.body.id}`, { token })).body.items;
    assert.deepEqual((await seen(parc)).map((a) => a.thresholdDays), [7]);
    assert.equal((await seen(rh)).length, 0);
  });
});
