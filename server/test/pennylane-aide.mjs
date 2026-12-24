// Outils communs aux essais de la liaison Pennylane : API démarrée avec un jeton factice et le faux Pennylane.
import assert from 'node:assert/strict';
import { after, afterEach, before } from 'node:test';
import { api, device, login, prisma, run, startApi, stopApi } from './helpers.mjs';
import { TOKEN, simulator } from './pennylane-simule.mjs';

export const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export const day = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d);
export const sum = (rows, field) => Math.round(rows.reduce((t, r) => t + Number(r[field]), 0) * 100);
export const tokens = {};
export let sim;
let n = 0;

/** `enabled` : liaison activée par l'administrateur avant les essais du fichier. */
export function setup({ enabled }) {
  before(async () => {
    sim = await simulator();
    await startApi({ PENNYLANE_API_TOKEN: TOKEN, PENNYLANE_API_URL: sim.url });
    for (const name of ['compta', 'admin', 'exploitation', 'rh', 'parc']) tokens[name] = (await login(`${name}@convoi.example`)).accessToken;
    tokens.driver = (await login('m.martin@convoi.example', { device: device() })).accessToken;
    if (enabled) ok(await settings());
  });
  after(async () => {
    await stopApi();
    await sim.stop();
  });
  afterEach(() => {
    sim.state.failure = () => undefined;
  });
}

export const compta = (method, path, body) => api(method, path, { token: tokens.compta, body });
export const status = async () => ok(await compta('GET', '/pennylane/status'));
export const settings = (changes = {}) => api('PUT', '/pennylane/settings', { token: tokens.admin, body: { enabled: true, automatic: false, charges: true, startOn: day(), ...changes } });
export const documents = async (view) => ok(await compta('GET', `/pennylane/documents?view=${view}&pageSize=200`)).items;
export const find = async (view, id) => (await documents(view)).find((d) => d.id === id);

/** Attend la fin de la tournée d'envoi. */
export async function settled() {
  for (let i = 0; i < 300; i++) {
    if (!(await status()).busy) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('File toujours occupée');
}
export async function client(extra = {}) {
  const key = `${run}${++n}`;
  return ok(await compta('POST', '/clients', { name: `Client Pennylane ${key}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon', ...extra }), 201);
}
const LINES = [{ designation: 'Transport', quantity: 1, unitPriceHt: 1000, vatRate: 20 }];
export async function invoice({ clientId, lines = LINES, ...rest } = {}) {
  const draft = ok(await compta('POST', '/invoices', { clientId: clientId ?? (await client()).id, lines, ...rest }), 201);
  return ok(await compta('POST', `/invoices/${draft.id}/issue`));
}
export async function credit(id, lines) {
  const draft = ok(await compta('POST', `/invoices/${id}/credit-notes`, { reason: 'Erreur de prix', ...(lines ? { lines } : {}) }), 201);
  return ok(await compta('POST', `/invoices/${draft.id}/issue`));
}
export async function charge(fields = {}, file = { data: PNG, type: 'image/png', name: 'ticket.png' }) {
  const natures = ok(await compta('GET', '/charge-natures'));
  const form = new FormData();
  for (const [k, v] of Object.entries({ spentOn: day(), natureId: natures[0].id, supplier: `Resto ${run} ${++n}`, amountTtcCents: 2_200, vatCents: 200, payment: 'CARD', paidBy: 'Société', ...fields })) if (v !== null) form.append(k, String(v));
  if (file) form.append('file', new Blob([file.data], { type: file.type }), file.name);
  return ok(await api('POST', '/charges', { token: tokens.compta, form }), 201);
}
/** Envoie et attend. */
export async function send(...ids) {
  const response = ok(await compta('POST', '/pennylane/send', { invoiceIds: ids }));
  await settled();
  return response;
}
/** Relance la file. `early` : sans attendre les 5 minutes qui suivent une réponse perdue. */
export const again = async ({ early = false } = {}) => {
  if (!early) await prisma.pennylaneItem.updateMany({ where: { uncertainAt: { not: null } }, data: { uncertainAt: new Date(Date.now() - 6 * 60_000) } });
  ok(await compta('POST', '/pennylane/run'));
  await settled();
};
export const remoteOf = (id) => sim.state.invoices.filter((i) => i.external_reference === id);

