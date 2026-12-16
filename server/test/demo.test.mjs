// Parcours de démonstration, sur les données du seed : service, mission, lettre de voiture avec réserve, SOS.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { api, device, login, prisma, startApi, stopApi } from './helpers.mjs';

const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], { type: 'image/png' });
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

before(startApi);
after(stopApi);

test('parcours de démonstration', async (t) => {
  const marc = (await login('m.martin@convoi.example', { device: device() })).accessToken;
  const exploitation = (await login('exploitation@convoi.example')).accessToken;
  const get = (path, token = marc) => api('GET', path, { token }).then(ok);

  const { assignment, checklists } = await get('/me/duty/checks');
  // Base de test déjà utilisée : le parcours ne se rejoue pas, il faut une base neuve
  if (!assignment || (await prisma.inspection.count({ where: { assignmentId: assignment.id } }))) {
    return t.skip('données de démonstration déjà utilisées');
  }
  assert.equal((await api('POST', '/me/duty/start', { token: marc, body: { latitude: 45.76, longitude: 4.83 } })).status, 409);

  for (const target of ['truck', 'trailer']) {
    const form = new FormData();
    const checklist = JSON.stringify(checklists[target].map(({ code }) => ({ code, ok: true })));
    const fields = { assignmentId: assignment.id, target, checklist, ...(target === 'truck' ? { mileageKm: 412_500 } : {}) };
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    for (const key of ['signature', 'front', 'rear', 'left', 'right']) form.append(key, png(), `${key}.png`);
    ok(await api('POST', '/me/inspections', { token: marc, form }), 201);
  }
  ok(await api('POST', '/me/duty/start', { token: marc, body: { latitude: 45.76, longitude: 4.83 } }), 201);
  const recordedAt = new Date().toISOString();
  ok(await api('POST', '/me/positions', { token: marc, body: { positions: [{ latitude: 45.77, longitude: 4.84, speedKmh: 60, recordedAt }] } }));
  assert.ok((await get('/gps/live', exploitation)).some((s) => s.truck.code === 'T-4521' && !s.gpsLost), 'visible sur la carte');

  const [mission] = await get('/me/missions');
  ok(await api('POST', `/me/missions/${mission.id}/start`, { token: marc }));
  const letter = new FormData();
  for (const [key, value] of Object.entries({ missionId: mission.id, number: 'DEMO-1', hasReserve: 'true', reserveReason: '2 palettes abîmées' })) letter.append(key, value);
  const jpeg = new Blob([readFileSync(new URL('../prisma/demo/cmr-1050-1.jpg', import.meta.url))], { type: 'image/jpeg' });
  for (const key of ['pages', 'reserve']) letter.append(key, jpeg, `${key}.jpg`);
  const { id } = ok(await api('POST', '/me/waybills', { token: marc, form: letter }), 201);
  ok(await api('POST', `/me/missions/${mission.id}/deliver`, { token: marc }));
  const box = await get('/waybills?status=TO_ASSIGN&hasReserve=true', exploitation);
  assert.ok(box.items.some((w) => w.id === id), 'la réserve arrive au bureau');

  const sos = ok(await api('POST', '/me/sos', { token: marc, body: { nature: 'ACCIDENT', latitude: 45.77, longitude: 4.84 } }), 201);
  assert.ok((await get('/alerts?type=SOS', exploitation)).items.some((a) => a.id === sos.id));
  ok(await api('POST', `/alerts/${sos.id}/take`, { token: exploitation }));
  assert.equal((await get('/me/sos/current')).sos.status, 'IN_PROGRESS');
  ok(await api('POST', `/alerts/${sos.id}/close`, { token: exploitation, body: {} }));
  ok(await api('POST', '/me/duty/end', { token: marc }), 204);
});
