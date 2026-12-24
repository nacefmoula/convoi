// Conducteur d'essai prêt à travailler : compte activé, camion affecté, état des lieux fait, service démarré si demandé.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDays, today } from '../dist/common/dates.js';
import { PASSWORD, api, device, login, prisma, run } from './helpers.mjs';

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export const ok = (response, ...statuses) => {
  assert.ok((statuses.length ? statuses : [200, 201, 204]).includes(response.status), `${response.status} ${JSON.stringify(response.body)}`);
  return response.body;
};
export const day = (n) => addDays(today(), n).toISOString().slice(0, 10);
const JPEG = readFileSync(new URL('../prisma/demo/cmr-1050-1.jpg', import.meta.url));
/** Formulaire avec fichiers : [champ, nom du fichier] ; une image JPEG si le nom finit par .jpg, PNG sinon. */
export const form = (fields, files = []) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  for (const [key, name] of files) {
    const isJpeg = name.endsWith('.jpg');
    data.append(key, new Blob([isJpeg ? JPEG : PNG], { type: isJpeg ? 'image/jpeg' : 'image/png' }), name);
  }
  return data;
};
export const LYON = { latitude: 45.764, longitude: 4.835 };

let count = 0;
export async function newDriver(tokens, name, { truck = true, working = false } = {}) {
  const [email, code] = [`${name}.${run}@essai.fr`, `S${++count}-${String(run).slice(-7)}`];
  const { activationCode, driver } = ok(await api('POST', '/drivers', { token: tokens.exploitation, body: { email, firstName: name, lastName: 'Essai' } }));
  ok(await api('POST', '/auth/activate', { body: { email, code: activationCode, password: PASSWORD } }));
  const { accessToken: token } = await login(email, { device: device(`${name}-${run}`) });
  const found = { id: driver.id, userId: driver.userId, email, token };
  if (truck) {
    found.truck = ok(await api('POST', '/trucks', { token: tokens.parc, body: { code, plate: code, brand: 'DAF', model: 'XF' } }));
    found.assignment = ok(await api('POST', '/assignments', { token: tokens.exploitation, body: { from: day(0), to: day(5), driverId: driver.id, truckId: found.truck.id } }));
    await prisma.inspection.create({ data: { driverId: driver.id, assignmentId: found.assignment.id, truckId: found.truck.id, type: 'DEPARTURE', signedAt: new Date(), checklist: [] } });
  }
  if (working) ok(await api('POST', '/me/duty/start', { token, body: LYON }));
  return found;
}

export async function officeTokens(...names) {
  const found = await Promise.all(names.map(async (name) => [name, (await login(`${name}@convoi.example`)).accessToken]));
  return Object.fromEntries(found);
}
