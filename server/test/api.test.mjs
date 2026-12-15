// Tests de bout en bout de l'API, sur une base séparée (convoi_test).
// Prérequis : « docker compose up -d ». Lancement : npm run test:e2e
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://convoi:convoi_dev_local@127.0.0.1:5432/convoi_test?schema=public';
const PORT = process.env.TEST_PORT ?? '3999';
const BASE = `http://127.0.0.1:${PORT}/api`;
const PASSWORD = 'Demo1234!';
const cwd = fileURLToPath(new URL('..', import.meta.url));
const env = {
  ...process.env,
  DATABASE_URL,
  PORT,
  JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
  JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
  AUTH_RATE_LIMIT: '1000',
};
const run = Date.now(); // rend les e-mails de test uniques

let server;
let serverLog = '';
let prisma;

async function api(method, path, { token, body } = {}) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const device = (installationId = `test-${run}`) => ({ installationId, name: 'Téléphone de test', platform: 'ANDROID' });

async function login(email, extra = {}) {
  const res = await api('POST', '/auth/login', { body: { email, password: PASSWORD, ...extra } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

before(async () => {
  execSync('npx prisma migrate deploy', { cwd, env, stdio: 'pipe' });
  execSync('npm run seed', { cwd, env, stdio: 'pipe' });
  prisma = new PrismaClient({ datasourceUrl: DATABASE_URL });

  server = spawn('node', ['dist/main.js'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch {
      // le serveur démarre encore
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`L'API n'a pas démarré :\n${serverLog}`);
});

after(async () => {
  server?.kill();
  await prisma?.$disconnect();
});

describe('authentification', () => {
  test('une route protégée refuse un appel sans jeton', async () => {
    assert.equal((await api('GET', '/users')).status, 401);
    assert.equal((await api('GET', '/auth/me', { token: 'faux' })).status, 401);
  });

  test('mauvais mot de passe et compte inconnu donnent la même réponse', async () => {
    const wrong = await api('POST', '/auth/login', { body: { email: 'admin@convoi.example', password: 'x' } });
    const unknown = await api('POST', '/auth/login', { body: { email: 'personne@exemple.fr', password: 'x' } });
    assert.equal(wrong.status, 401);
    assert.deepEqual(unknown.body, wrong.body);
  });

  test('un conducteur doit indiquer son appareil', async () => {
    const res = await api('POST', '/auth/login', { body: { email: 'm.martin@convoi.example', password: PASSWORD } });
    assert.equal(res.status, 400);
    const session = await login('m.martin@convoi.example', { device: device() });
    assert.equal(session.user.role, 'CONDUCTEUR');
    assert.ok(session.user.driver.id);
  });

  test('les champs inconnus sont refusés', async () => {
    const res = await api('POST', '/auth/login', {
      body: { email: 'admin@convoi.example', password: PASSWORD, role: 'SUPER_ADMIN' },
    });
    assert.equal(res.status, 400);
  });

  test('le renouvellement fonctionne jusqu’à la déconnexion', async () => {
    for (const session of [
      await login('rh@convoi.example'),
      await login('k.diallo@convoi.example', { device: device() }),
    ]) {
      const { refreshToken, accessToken } = session;
      const renewed = await api('POST', '/auth/refresh', { body: { refreshToken } });
      assert.equal(renewed.status, 200);
      assert.equal((await api('GET', '/auth/me', { token: renewed.body.accessToken })).status, 200);

      assert.equal((await api('POST', '/auth/logout', { token: accessToken })).status, 204);
      assert.equal((await api('GET', '/auth/me', { token: accessToken })).status, 401);
      assert.equal((await api('POST', '/auth/refresh', { body: { refreshToken } })).status, 401);
    }
  });
});

describe('rôles', () => {
  test('seul le super-administrateur gère les utilisateurs', async () => {
    for (const email of ['exploitation', 'rh', 'parc', 'compta']) {
      const { accessToken } = await login(`${email}@convoi.example`);
      assert.equal((await api('GET', '/users', { token: accessToken })).status, 403, email);
      assert.equal((await api('GET', '/audit-logs', { token: accessToken })).status, 403, email);
    }
    const driver = await login('m.martin@convoi.example', { device: device() });
    assert.equal((await api('GET', '/users', { token: driver.accessToken })).status, 403);
  });

  test('aucun mot de passe ni code n’est renvoyé', async () => {
    const { accessToken } = await login('admin@convoi.example');
    const res = await api('GET', '/users?pageSize=200', { token: accessToken });
    assert.equal(res.status, 200);
    assert.doesNotMatch(JSON.stringify(res.body), /passwordHash|activationCodeHash|scrypt:/);
  });
});

describe('comptes, activation et audit', () => {
  let admin;
  const email = `nouveau.${run}@convoi.example`;

  before(async () => {
    admin = (await login('admin@convoi.example')).accessToken;
  });

  test('création, activation, désactivation', async () => {
    const created = await api('POST', '/users', {
      token: admin,
      body: { email, firstName: 'Nouveau', lastName: 'Conducteur', role: 'CONDUCTEUR' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { user, activationCode } = created.body;
    assert.ok(user.driver.id, 'la fiche conducteur est créée avec le compte');

    const activation = { email, code: activationCode.toLowerCase(), password: PASSWORD };
    assert.equal((await api('POST', '/auth/activate', { body: activation })).status, 204);
    assert.equal((await api('POST', '/auth/activate', { body: activation })).status, 400, 'code à usage unique');
    const session = await login(email, { device: device() });

    const audit = await api('GET', `/audit-logs?entityId=${user.id}`, { token: admin });
    const actions = audit.body.items.map((i) => i.action);
    for (const action of ['CREATE', 'ACTIVATE', 'LOGIN']) assert.ok(actions.includes(action), action);
    assert.doesNotMatch(JSON.stringify(audit.body), /passwordHash|activationCodeHash|scrypt:/);

    const off = await api('PATCH', `/users/${user.id}`, { token: admin, body: { isActive: false } });
    assert.equal(off.status, 200);
    assert.equal((await api('GET', '/auth/me', { token: session.accessToken })).status, 401);
  });

  test('un e-mail déjà utilisé est refusé', async () => {
    const res = await api('POST', '/users', {
      token: admin,
      body: { email: 'admin@convoi.example', firstName: 'A', lastName: 'B', role: 'RH' },
    });
    assert.equal(res.status, 409);
  });

  test('l’administrateur ne peut pas se désactiver', async () => {
    const me = await api('GET', '/auth/me', { token: admin });
    const res = await api('PATCH', `/users/${me.body.id}`, { token: admin, body: { isActive: false } });
    assert.equal(res.status, 400);
  });

  test('un appareil révoqué est coupé immédiatement et ne peut plus se reconnecter', async () => {
    const phone = device(`revoque-${run}`);
    const session = await login('l.petit@convoi.example', { device: phone });
    const exploitation = (await login('exploitation@convoi.example')).accessToken;

    const list = await api('GET', `/drivers/${session.user.driver.id}/devices`, { token: exploitation });
    const found = await prisma.device.findFirst({ where: { installationId: phone.installationId } });
    assert.ok(list.body.some((d) => d.id === found.id));
    assert.equal((await api('POST', `/devices/${found.id}/revoke`, { token: exploitation })).status, 200);

    assert.equal((await api('GET', '/auth/me', { token: session.accessToken })).status, 401);
    const { refreshToken } = session;
    assert.equal((await api('POST', '/auth/refresh', { body: { refreshToken } })).status, 401);
    const again = await api('POST', '/auth/login', {
      body: { email: 'l.petit@convoi.example', password: PASSWORD, device: phone },
    });
    assert.equal(again.status, 403);
  });
});

describe('contraintes de la base', () => {
  // Chaque vérification se fait dans une transaction annulée : rien n'est conservé.
  const rollback = new Error('annulation');
  const inTransaction = (work) =>
    prisma.$transaction(async (tx) => {
      await work(tx);
      throw rollback;
    });

  const fixtures = async () => ({
    drivers: await prisma.driver.findMany({ take: 2 }),
    truck: await prisma.truck.findFirstOrThrow(),
  });

  test('un camion ne peut pas avoir deux affectations qui se chevauchent', async () => {
    const { drivers, truck } = await fixtures();
    const period = { startAt: new Date('2030-01-01'), endAt: new Date('2030-01-05'), truckId: truck.id };
    await assert.rejects(
      inTransaction(async (tx) => {
        await tx.assignment.create({ data: { ...period, driverId: drivers[0].id } });
        await tx.assignment.create({ data: { ...period, driverId: drivers[1].id } });
      }),
      /Assignment_truck_no_overlap/,
    );
  });

  test('un état des lieux ou un document vise un camion OU une remorque', async () => {
    await assert.rejects(
      inTransaction((tx) => tx.vehicleDocument.create({ data: { type: 'ASSURANCE' } })),
      /VehicleDocument_one_vehicle/,
    );
  });

  test('un conducteur n’a qu’un seul service ouvert', async () => {
    const { drivers, truck } = await fixtures();
    await assert.rejects(
      inTransaction(async (tx) => {
        const driverId = drivers[0].id;
        const assignment = await tx.assignment.create({
          data: { driverId, truckId: truck.id, startAt: new Date('2031-01-01'), endAt: new Date('2031-01-02') },
        });
        const phone = await tx.device.create({
          data: { driverId, installationId: `contrainte-${run}`, name: 'x', platform: 'ANDROID' },
        });
        const duty = { driverId, assignmentId: assignment.id, deviceId: phone.id };
        await tx.dutySession.create({ data: duty });
        await tx.dutySession.create({ data: duty });
      }),
      (error) => error.code === 'P2002',
    );
  });
});
