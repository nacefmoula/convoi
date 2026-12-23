// Réponse du serveur coupée ou illisible : toujours une phrase en français, jamais le message du navigateur.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { ApiError, reach, readBlob, readJson } from '../src/answer.ts';

let url;
const server = createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'application/json', ...(request.url === '/entier' ? {} : { 'Content-Length': '1000' }) });
  if (request.url === '/entier') return response.end('{"total":3}');
  response.write('{"total":');
  if (request.url === '/coupe') setTimeout(() => response.destroy(), 20); // « /muet » : la fin n'arrive jamais
});
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const clear = (error) => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.status, 0);
  assert.match(error.message, /^(Connexion impossible|La réponse du serveur est incomplète)\. /);
  return true;
};

test('réponse entière : lue telle quelle, vide = rien', async () => {
  assert.deepEqual(await readJson(await reach(`${url}/entier`, {})), { total: 3 });
  assert.equal(await readJson(new Response('')), undefined);
});

test('réponse coupée au milieu, abandonnée faute de suite, ou illisible', async () => {
  await assert.rejects(readJson(await reach(`${url}/coupe`, {})), clear);
  await assert.rejects(readBlob(await reach(`${url}/coupe`, {})), clear);
  const controller = new AbortController();
  const response = await reach(`${url}/muet`, { signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(readJson(response), clear);
  await assert.rejects(readJson(new Response('<html>')), clear);
});

test('serveur injoignable', async () => {
  await assert.rejects(reach('http://127.0.0.1:1/', {}), clear);
});
