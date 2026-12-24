// Mode production : configuration refusée si elle est incomplète, base vierge, premier administrateur, sécurité des réponses.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { TLSSocket } from 'node:tls';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { BASE, DATABASE_URL, api, prisma, run, startApi, stopApi } from './helpers.mjs';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const { validateEnv } = createRequire(import.meta.url)('../dist/common/env.js');
const hex = (bytes) => randomBytes(bytes).toString('hex');
const SITE = 'https://convoi.exemple.fr';
const ROOT = BASE.replace(/\/api$/, '');

const complete = () => ({
  NODE_ENV: 'production',
  DATABASE_URL: `postgresql://convoi:${hex(16)}@postgres:5432/convoi`,
  JWT_ACCESS_SECRET: hex(32),
  JWT_REFRESH_SECRET: hex(32),
  PUBLIC_URL: SITE,
  SMTP_HOST: 'smtp.fournisseur.fr',
  SMTP_PORT: '587',
  SMTP_USER: 'facturation@exemple.fr',
  SMTP_PASSWORD: hex(8),
  MAIL_FROM: 'Convoi <facturation@transport-essai.fr>',
});

describe('configuration de production', () => {
  test('complète : acceptée', () => assert.ok(validateEnv(complete())));

  const refused = {
    'secret absent': { JWT_ACCESS_SECRET: undefined },
    "secret d'exemple": { JWT_ACCESS_SECRET: 'a_generer_a_generer_a_generer_a_generer' },
    'secret trop simple': { JWT_REFRESH_SECRET: 'x'.repeat(64) },
    'mot de passe de la base du poste de développement': { DATABASE_URL: 'postgresql://convoi:convoi_dev_local@postgres:5432/convoi' },
    'mot de passe de la base absent': { DATABASE_URL: 'postgresql://convoi@postgres:5432/convoi' },
    'adresse du site absente': { PUBLIC_URL: '' },
    'adresse du site en http': { PUBLIC_URL: 'http://convoi.exemple.fr' },
    'GPS de démonstration': { DEMO_GPS: 'true' },
    'démo en ligne': { DEMO_ONLINE: 'true', DEMO_PASSWORD: 'Un-mot-de-passe-1' },
    'mot de passe de démonstration': { DEMO_PASSWORD: 'Demo1234!' },
    'Mailpit': { SMTP_HOST: 'mailpit' },
    'envoi local': { SMTP_HOST: '127.0.0.1' },
    'identifiant SMTP absent': { SMTP_USER: '' },
    'mot de passe SMTP absent': { SMTP_PASSWORD: '' },
    'expéditeur absent': { MAIL_FROM: '' },
    'expéditeur de l’exemple': { MAIL_FROM: 'Convoi <facturation@exemple.fr>' },
    'Pennylane simulé': { PENNYLANE_API_URL: 'http://127.0.0.1:4555/' },
  };
  for (const [name, change] of Object.entries(refused)) {
    test(`${name} : refusé, sans écrire la valeur`, () => {
      const env = { ...complete(), ...change };
      assert.throws(() => validateEnv(env), (error) => {
        for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'SMTP_PASSWORD', 'DATABASE_URL', 'DEMO_PASSWORD']) {
          if (env[key]) assert.ok(!error.message.includes(env[key]), `${key} écrit dans le message`);
        }
        return true;
      });
    });
  }

  test('toutes les erreurs sont données en une fois', () => {
    assert.throws(() => validateEnv({ ...complete(), SMTP_HOST: '', PUBLIC_URL: '', DEMO_GPS: 'true' }), /PUBLIC_URL[\s\S]*DEMO_GPS[\s\S]*SMTP_HOST/);
  });
});

describe('API de production sur une base vierge', () => {
  const role = `convoi_vierge_${run}`;
  const password = hex(16);
  const url = new URL(DATABASE_URL);
  url.username = role;
  url.password = password;
  url.searchParams.set('schema', role);
  const dist = mkdtempSync(join(tmpdir(), 'convoi-site-'));
  const backup = join(dist, 'sauvegarde.json');
  let owner;
  let smtp;
  let encryption = false; // le serveur d'e-mails propose-t-il STARTTLS ?
  const received = []; // [« clair » ou « chiffré », ligne]
  const EMAIL = 'direction@exemple.fr';
  const CHOSEN = 'Route-Lyon-2027';
  let code;
  let token;
  let invoiceId;

  const admin = (...args) =>
    execFileSync('node', ['dist/cli/administrateur.js', ...args], { cwd, env: { ...process.env, DATABASE_URL: url.href }, encoding: 'utf8', stdio: 'pipe' });
  /** Appel tel que le relais (Caddy) le transmet : `ip` est l'adresse qu'il a vue. */
  const from = (ip, path, body) =>
    fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });

  before(async () => {
    owner = new PrismaClient({ datasourceUrl: DATABASE_URL });
    await owner.$executeRawUnsafe(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
    await owner.$executeRawUnsafe(`GRANT CREATE ON DATABASE "${url.pathname.slice(1)}" TO ${role}`);
    await owner.$executeRawUnsafe(`CREATE SCHEMA ${role} AUTHORIZATION ${role}`);
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>back-office</title>');
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'assets', 'page-a1b2.js'), '1');
    // Faux serveur d'e-mails : avec ou sans chiffrement, il note tout ce qu'il reçoit
    const pem = (name) => join(dist, name);
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=smtp-essai', '-addext', 'subjectAltName=IP:127.0.0.2', '-keyout', pem('cle.pem'), '-out', pem('cert.pem')], { stdio: 'pipe' });
    const talk = (socket, how) => {
      let content = null; // message en cours de réception (il arrive en plusieurs morceaux)
      socket.on('error', () => {});
      socket.on('data', (data) => {
        const line = data.toString();
        received.push([how, line]);
        if (content !== null) {
          content += line;
          if (content.endsWith('\r\n.\r\n')) { content = null; socket.write('250 recu\r\n'); }
          return;
        }
        if (/^EHLO/i.test(line)) socket.write(`250-essai\r\n${encryption && how === 'clair' ? '250-STARTTLS\r\n' : ''}250 AUTH PLAIN\r\n`);
        else if (/^STARTTLS/i.test(line) && encryption) {
          socket.write('220 pret\r\n');
          socket.removeAllListeners('data');
          talk(new TLSSocket(socket, { isServer: true, key: readFileSync(pem('cle.pem')), cert: readFileSync(pem('cert.pem')) }), 'chiffré');
        } else if (/^AUTH/i.test(line)) socket.write('235 ok\r\n');
        else if (/^DATA/i.test(line)) { content = ''; socket.write('354 envoyez\r\n'); }
        else if (/^QUIT/i.test(line)) socket.end('221 fin\r\n');
        else socket.write('250 ok\r\n');
      });
    };
    smtp = createServer((socket) => { socket.write('220 essai ESMTP\r\n'); talk(socket, 'clair'); });
    await new Promise((resolve) => smtp.listen(0, '127.0.0.2', resolve));
    await startApi(
      { ...complete(), DATABASE_URL: url.href, SMTP_HOST: '127.0.0.2', SMTP_PORT: String(smtp.address().port), AUTH_RATE_LIMIT: '10', BACKOFFICE_DIST: dist, BACKUP_STATUS_FILE: backup, NODE_EXTRA_CA_CERTS: join(dist, 'cert.pem') },
      { seed: false, databaseUrl: url.href },
    );
  });
  after(async () => {
    await stopApi();
    smtp.close();
    await owner.$executeRawUnsafe(`DROP SCHEMA ${role} CASCADE`);
    await owner.$executeRawUnsafe(`DROP OWNED BY ${role}`);
    await owner.$executeRawUnsafe(`DROP ROLE ${role}`);
    await owner.$disconnect();
    rmSync(dist, { recursive: true, force: true });
  });

  test('la base ne contient aucune donnée de démonstration, et les scripts de démonstration sont refusés', async () => {
    for (const model of ['user', 'driver', 'truck', 'trailer', 'client', 'mission', 'invoice', 'quote', 'charge', 'appSetting']) {
      assert.equal(await prisma[model].count(), 0, model);
    }
    for (const script of ['seed', 'seed:cost', 'seed:rentabilite']) {
      assert.throws(() => execFileSync('npm', ['run', '-s', script], { cwd, env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: url.href }, stdio: 'pipe' }), /Refusé/);
    }
    assert.equal(await prisma.user.count(), 0);
  });

  test('en-têtes de sécurité, site servi, Swagger absent', async () => {
    const page = await fetch(`${ROOT}/conducteurs`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /back-office/);
    for (const path of ['/docs', '/docs-json', '/docs/swagger-ui-init.js']) {
      assert.doesNotMatch(await (await fetch(ROOT + path)).text(), /swagger|openapi/i, path);
    }
    for (const response of [page, await fetch(`${BASE}/health`), await fetch(`${BASE}/users`)]) {
      assert.match(response.headers.get('strict-transport-security'), /max-age=31536000/);
      assert.match(response.headers.get('content-security-policy'), /default-src 'self'.*script-src 'self';.*frame-ancestors 'none'/);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('x-frame-options'), 'DENY');
      assert.equal(response.headers.get('x-powered-by'), null);
    }
    for (const path of ['/health', '/users']) {
      assert.equal((await fetch(BASE + path)).headers.get('cache-control'), 'no-store', 'rien de l’API ne reste sur le disque du poste');
    }
  });

  test('fichiers du site : gardés par le navigateur ; page relue à chaque visite, y compris par un service de surveillance', async () => {
    const [file, page, watched, gone] = [await fetch(`${ROOT}/assets/page-a1b2.js`), await fetch(ROOT), await fetch(ROOT, { method: 'HEAD' }), await fetch(`${ROOT}/assets/ancienne-c3d4.js`)];
    assert.match(file.headers.get('cache-control'), /max-age=31536000, immutable/);
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.equal(watched.status, 200);
    assert.equal(gone.status, 404, 'un fichier disparu ne doit pas être remplacé par la page');
    assert.doesNotMatch(await gone.text(), /ENOENT|\/tmp|node_modules/, 'chemin du serveur');
  });

  test('CORS : le site seulement', async () => {
    const allowed = async (origin) => (await fetch(`${BASE}/health`, { headers: { Origin: origin } })).headers.get('access-control-allow-origin');
    assert.equal(await allowed(SITE), SITE);
    assert.notEqual(await allowed('https://pirate.example'), 'https://pirate.example');
    assert.notEqual(await allowed('http://localhost:5173'), 'http://localhost:5173');
  });

  test('premier administrateur : un seul, avec un code à usage unique', async () => {
    assert.throws(() => admin('creer', '--email', 'pas-une-adresse', '--prenom', 'A', '--nom', 'B'), /invalide/);
    assert.throws(() => admin('creer', '--email', EMAIL), /--prenom/);
    const output = admin('creer', '--email', EMAIL.toUpperCase(), '--prenom', 'Camille', '--nom', 'Durand');
    code = /activation : ([A-Z0-9]{8})/.exec(output)[1];
    assert.throws(() => admin('creer', '--email', 'autre@exemple.fr', '--prenom', 'A', '--nom', 'B'), /existe déjà/);
    assert.equal(await prisma.user.count(), 1);
    assert.equal(JSON.stringify(await prisma.auditLog.findMany()).includes(code), false, 'code écrit dans le journal');
    // Réglages de départ : de quoi faire un état des lieux et ouvrir le prix de revient
    assert.equal(await prisma.costContribution.count({ where: { toVerify: true } }), 16);
    assert.equal((await prisma.costYearSettings.findFirst()).structureCostCents, 0, 'aucun montant inventé');
  });

  test('le mot de passe est choisi à la première connexion ; trop simple ou de démonstration : refusé', async () => {
    assert.equal((await api('POST', '/auth/login', { body: { email: EMAIL, password: code } })).status, 401, 'le code n’est pas un mot de passe');
    for (const weak of ['abcdefgh', 'motdepasse1', 'Ab1!', 'Demo1234!']) {
      assert.equal((await api('POST', '/auth/activate', { body: { email: EMAIL, code, password: weak } })).status, 400, weak);
    }
    assert.equal((await api('POST', '/auth/activate', { body: { email: EMAIL, code, password: CHOSEN } })).status, 204);
    assert.equal((await from('9.9.9.1', '/auth/activate', { email: EMAIL, code, password: `${CHOSEN}x` })).status, 400, 'code déjà utilisé');
    const session = await (await from('9.9.9.1', '/auth/login', { email: EMAIL, password: CHOSEN })).json();
    assert.equal(session.user.role, 'SUPER_ADMIN');
    token = session.accessToken;
  });

  test('changer son mot de passe ferme les autres sessions et garde la sienne', async () => {
    const change = (currentPassword, newPassword) => api('POST', '/auth/password', { token, body: { currentPassword, newPassword } });
    assert.equal((await change('faux', 'Nouveau-2027')).status, 400);
    assert.equal((await change(CHOSEN, 'simple')).status, 400);
    assert.equal((await change(CHOSEN, CHOSEN)).status, 400);
    const other = (await (await from('9.9.9.2', '/auth/login', { email: EMAIL, password: CHOSEN })).json()).accessToken;
    const changed = await change(CHOSEN, `${CHOSEN}-bis`);
    assert.equal(changed.status, 200);
    assert.equal((await api('GET', '/auth/me', { token: other })).status, 401);
    token = changed.body.accessToken;
    assert.equal((await api('GET', '/auth/me', { token })).status, 200);
    assert.equal((await from('9.9.9.2', '/auth/login', { email: EMAIL, password: CHOSEN })).status, 401);
    const trace = await prisma.auditLog.findFirst({ where: { action: 'UPDATE', entity: 'User' } });
    assert.deepEqual(trace.after, { passwordChanged: true });
  });

  test('toutes les pages s’ouvrent sur une base vide', async () => {
    const month = new Date().toISOString().slice(0, 7);
    const paths = [
      '/drivers', '/trucks', '/trailers', '/missions', '/waybills', '/clients', '/quotes', '/invoices', '/reminders', '/expenses', '/charges', '/charges/checks', '/leaves', '/alerts', '/users',
      '/audit-logs', '/assignments', '/inspections', '/leases', '/fco-planning', '/appointments', '/warnings', '/equipment', '/driver-documents/expiring', '/pennylane/status', '/cost/settings', '/cost/fuel',
      `/ratings/month/${month}`, `/profitability?period=month&date=${month}-01`, '/profitability/trend?period=week', `/accounting-export/summary?month=${month}`, '/settings/company',
    ];
    for (const path of paths) {
      const response = await api('GET', path, { token });
      assert.equal(response.status, 200, `${path} : ${JSON.stringify(response.body)}`);
    }
  });

  test('une facture ne part pas avec des mentions légales « À COMPLÉTER »', async () => {
    const client = (await api('POST', '/clients', { token, body: { name: 'Client Un', address: '1 rue A', postalCode: '69000', city: 'Lyon' } })).body;
    const draft = (await api('POST', '/invoices', { token, body: { clientId: client.id, lines: [{ designation: 'Transport', quantity: 1, unitPriceHt: 100, vatRate: 20 }] } })).body;
    const early = await api('POST', `/invoices/${draft.id}/issue`, { token });
    assert.equal(early.status, 409);
    assert.match(early.body.message, /SIRET.*IBAN/);
    const company = { capital: '10 000 €', siret: '00000000000012', vatNumber: 'FR12000000000', iban: 'FR7630006000011234567890189', bic: 'AGRIFRPP', latePenalty: '12,40 % par an', discountTerms: 'Aucun escompte' };
    assert.equal((await api('PATCH', '/settings/company', { token, body: company })).status, 200);
    const issued = await api('POST', `/invoices/${draft.id}/issue`, { token });
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    assert.match(issued.body.number, /^F-\d{4}-0001$/);

    invoiceId = draft.id;
  });

  test('e-mails : jamais sans chiffrement, puis envoyés avec', async () => {
    const send = () => api('POST', `/invoices/${invoiceId}/send`, { token, body: { to: 'client@exemple.fr' } });
    const refused = await send();
    assert.equal(refused.status, 503, JSON.stringify(refused.body));
    assert.match(refused.body.message, /n'est pas parti/);
    assert.ok(received.some(([, line]) => /^EHLO/i.test(line)), 'le serveur a été contacté');
    assert.ok(!received.some(([, line]) => /^AUTH|MAIL FROM|client@exemple/i.test(line)), 'ni identifiant, ni contenu');

    encryption = true;
    received.length = 0;
    const sent = await send();
    assert.ok(sent.status < 300, JSON.stringify(sent.body));
    const secret = received.filter(([, line]) => /^AUTH|MAIL FROM|client@exemple/i.test(line));
    assert.ok(secret.length >= 3 && secret.every(([how]) => how === 'chiffré'), 'tout passe après le chiffrement');
  });

  test('limite de connexion par adresse, sans se laisser tromper par un en-tête inventé', async () => {
    const statuses = [];
    for (let i = 0; i < 12; i++) statuses.push((await from(`1.1.1.${i}, 7.7.7.7`, '/auth/login', { email: `inconnu${i}@exemple.fr`, password: 'x' })).status);
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(401));
    assert.deepEqual(statuses.slice(10), [429, 429], 'adresses inventées devant la vraie');
    assert.equal((await from('8.8.8.8', '/auth/login', { email: 'inconnu@exemple.fr', password: 'x' })).status, 401, 'une autre adresse n’est pas bloquée');
  });

  test('limite par compte : dix échecs bloquent la connexion Internet fautive, jamais le titulaire du compte', async () => {
    const attempt = (ip, email, password = 'x') => from(ip, '/auth/login', { email, password });
    // La limite par adresse (10 par minute) compterait aussi : on change d'adresse dans le même réseau IPv6, compté comme un seul
    const intruder = (i) => `2001:db8:1:1::${i + 1}`;
    for (let i = 0; i < 10; i++) assert.equal((await attempt(intruder(i), EMAIL)).status, 401);
    const blocked = await attempt(intruder(50), EMAIL.toUpperCase());
    assert.equal(blocked.status, 429, 'même abonné, autre adresse');
    assert.match((await blocked.json()).message, /réessayez dans|Trop de tentatives/);
    assert.equal((await attempt('9.9.9.1', EMAIL, `${CHOSEN}-bis`)).status, 200, 'le titulaire se connecte de chez lui');
    assert.equal(await prisma.auditLog.count({ where: { action: 'LOGIN_BLOCKED' } }), 1, 'écrit une fois dans le journal');
  });

  test('compte essayé depuis cent adresses : seule une connexion déjà connue passe encore', async () => {
    for (let i = 0; i < 100; i++) await from(`6.6.${i}.1`, '/auth/login', { email: EMAIL, password: 'x' });
    assert.equal((await from('6.7.1.1', '/auth/login', { email: EMAIL, password: `${CHOSEN}-bis` })).status, 429, 'adresse jamais vue');
    assert.equal((await from('9.9.9.1', '/auth/login', { email: EMAIL, password: `${CHOSEN}-bis` })).status, 200, 'adresse habituelle');
  });

  test('mot de passe perdu : nouveau code depuis le serveur, anciennes sessions fermées', async () => {
    assert.throws(() => admin('reinitialiser', '--email', 'inconnu@exemple.fr'), /Aucun administrateur/);
    const next = /activation : ([A-Z0-9]{8})/.exec(admin('reinitialiser', '--email', EMAIL))[1];
    assert.equal((await api('GET', '/auth/me', { token })).status, 401);
    assert.equal((await from('9.9.9.1', '/auth/activate', { email: EMAIL, code: next, password: CHOSEN })).status, 204);
    assert.equal((await from('9.9.9.1', '/auth/login', { email: EMAIL, password: CHOSEN })).status, 200);
  });

  test('santé : état des sauvegardes, et 503 quand la base ne répond plus', async () => {
    const { accessToken } = await (await from('9.9.9.1', '/auth/login', { email: EMAIL, password: CHOSEN })).json();
    const state = async () => (await api('GET', '/health/backup', { token: accessToken })).body.backup;
    assert.equal((await fetch(`${BASE}/health/backup`)).status, 401);
    assert.deepEqual(await state(), { local: 'none', remote: 'none' });
    const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
    writeFileSync(backup, JSON.stringify({ local: hoursAgo(1), remote: 'off' }));
    assert.deepEqual(await state(), { local: 'ok', remote: 'off' });
    writeFileSync(backup, JSON.stringify({ local: hoursAgo(2), remote: hoursAgo(50) }));
    assert.deepEqual(await state(), { local: 'ok', remote: 'late' });
    writeFileSync(backup, JSON.stringify({ local: hoursAgo(1), remote: hoursAgo(1), damaged: true }));
    assert.deepEqual(await state(), { local: 'damaged', remote: 'ok' });
    assert.equal(typeof (await api('GET', '/health/backup', { token: accessToken })).body.diskLow, 'boolean');
    // L'adresse publique, faite pour la surveillance, ne dit rien des sauvegardes
    for (const path of [`${BASE}/health`, `${ROOT}/health`]) assert.deepEqual(await (await fetch(path)).json(), { status: 'ok' });

    await owner.$executeRawUnsafe(`ALTER ROLE ${role} NOLOGIN`);
    await owner.$queryRawUnsafe(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '${role}'`);
    const down = await fetch(`${BASE}/health`);
    assert.equal(down.status, 503);
    assert.doesNotMatch(await down.text(), /postgres|prisma|SELECT/i);
  });
});
