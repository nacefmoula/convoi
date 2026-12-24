// Démarre l'API sur une base et un dossier de fichiers réservés aux tests.
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { PrismaClient } from '@prisma/client';

export const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://convoi:convoi_dev_local@127.0.0.1:5432/convoi_test?schema=public';
const PORT = process.env.TEST_PORT ?? '3999';
export const BASE = `http://127.0.0.1:${PORT}/api`;
const cwd = fileURLToPath(new URL('..', import.meta.url));

/** Boîte e-mail de test (Mailpit) : à changer avec SMTP_PORT si les ports habituels sont pris. */
export const MAILPIT = process.env.TEST_MAILPIT_URL ?? 'http://127.0.0.1:8025';
export const PASSWORD = 'Demo1234!';
export const run = Date.now(); // rend les données de test uniques
export let prisma;

let server;
export let uploads; // dossier des fichiers de cet essai
let log = '';

/**
 * `extraEnv` : variables d'environnement propres à un test (par exemple l'adresse d'un service simulé).
 * `seed: false` : base laissée vierge ; `databaseUrl` : autre base que celle des tests.
 */
export async function startApi(extraEnv = {}, { seed = true, databaseUrl = DATABASE_URL } = {}) {
  uploads = mkdtempSync(join(tmpdir(), 'convoi-test-'));
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    PORT,
    UPLOAD_DIR: uploads,
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    AUTH_RATE_LIMIT: '1000',
    FUEL_AUTO_REFRESH: 'false', // jamais de relevé en ligne pendant les tests, sauf source simulée
    ...extraEnv,
  };
  execSync('npx prisma migrate deploy', { cwd, env, stdio: 'pipe' });
  if (seed) execSync('npm run seed', { cwd, env, stdio: 'pipe' });
  prisma = new PrismaClient({ datasourceUrl: databaseUrl });

  server = spawn('node', ['dist/main.js'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch {
      // le serveur démarre encore
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`L'API n'a pas démarré :\n${log}`);
}

export async function stopApi() {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  await prisma?.$disconnect();
  if (uploads) rmSync(uploads, { recursive: true, force: true });
}

/** Lance un script de données (seed:cost, seed:rentabilite) sur la base et le dossier de fichiers de l'API d'essai. */
export function runScript(name) {
  execSync(`npm run ${name}`, { cwd, env: { ...process.env, DATABASE_URL, UPLOAD_DIR: uploads }, stdio: 'pipe' });
}

/** `body` = JSON ; `form` = envoi multipart. */
export async function api(method, path, { token, body, form } = {}) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  const text = await response.text();
  const json = response.headers.get('content-type')?.includes('json');
  return { status: response.status, body: text && json ? JSON.parse(text) : text || null };
}

export const device = (installationId = `test-${run}`) => ({
  installationId,
  name: 'Téléphone de test',
  platform: 'ANDROID',
});

export async function login(email, extra = {}) {
  const res = await api('POST', '/auth/login', { body: { email, password: PASSWORD, ...extra } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

/** Texte d'un PDF produit par l'API (polices standard, caractères Windows-1252) : de quoi vérifier ce qui y est écrit. */
export function pdfText(buffer) {
  const data = Buffer.from(buffer);
  let text = '';
  for (let at = data.indexOf('stream'); at !== -1; at = data.indexOf('stream', at + 6)) {
    if (data.subarray(at - 3, at).toString() === 'end') continue;
    const start = at + (data[at + 6] === 13 ? 8 : 7);
    const end = data.indexOf('endstream', start);
    try {
      const content = inflateSync(data.subarray(start, end)).toString('latin1');
      for (const [, shown] of content.matchAll(/\[([^\]]*)\] TJ/g)) {
        text += [...shown.matchAll(/<([0-9a-f]+)>/gi)].map(([, hex]) => new TextDecoder('windows-1252').decode(Buffer.from(hex, 'hex'))).join('') + '\n';
      }
    } catch {
      // image ou flux non compressé
    }
  }
  return text;
}

/** Télécharge un PDF de l'API. */
export async function pdf(path, token) {
  const response = await fetch(BASE + path, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200, `${path} : ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}
