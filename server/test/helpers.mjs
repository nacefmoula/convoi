// Démarre l'API sur une base et un dossier de fichiers réservés aux tests.
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://convoi:convoi_dev_local@127.0.0.1:5432/convoi_test?schema=public';
const PORT = process.env.TEST_PORT ?? '3999';
const BASE = `http://127.0.0.1:${PORT}/api`;
const cwd = fileURLToPath(new URL('..', import.meta.url));

export const PASSWORD = 'Demo1234!';
export const run = Date.now(); // rend les données de test uniques
export let prisma;

let server;
let uploads;
let log = '';

/** `extraEnv` : variables d'environnement propres à un test (par exemple l'adresse d'un service simulé). */
export async function startApi(extraEnv = {}) {
  uploads = mkdtempSync(join(tmpdir(), 'convoi-test-'));
  const env = {
    ...process.env,
    DATABASE_URL,
    PORT,
    UPLOAD_DIR: uploads,
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    AUTH_RATE_LIMIT: '1000',
    FUEL_AUTO_REFRESH: 'false', // jamais de relevé en ligne pendant les tests, sauf source simulée
    ...extraEnv,
  };
  execSync('npx prisma migrate deploy', { cwd, env, stdio: 'pipe' });
  execSync('npm run seed', { cwd, env, stdio: 'pipe' });
  prisma = new PrismaClient({ datasourceUrl: DATABASE_URL });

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
