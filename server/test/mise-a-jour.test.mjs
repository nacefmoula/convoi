// Mise à jour du serveur de production : ce que fait ./production.sh quand une étape échoue.
// Le script tourne pour de vrai sur un dépôt Git d'essai ; seul Docker est remplacé par un faux, qui note les appels. La réparation de
// la base (dernier bloc) est vérifiée avec le vrai Prisma, dans un schéma à part de la base de test.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { DATABASE_URL, run } from './helpers.mjs';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const SERVEUR = join(RACINE, 'server');
const temporaires = [];
after(() => temporaires.forEach((dossier) => rmSync(dossier, { recursive: true, force: true })));

/** Faux « docker » : l'état est dans des fichiers de $FAUX, chaque appel utile est noté dans $FAUX/appels. */
const DOCKER = `#!/usr/bin/env bash
note() { echo "$*" >> "$FAUX/appels"; }
panne() { [ "$(cat "$FAUX/panne" 2>/dev/null)" = "$1" ]; }
ancienne="$(cat "$FAUX/ancienne")"; en_place="$(cat "$FAUX/image")"
repond() { # la version en place démarre-t-elle ?
  [ -f "$FAUX/lance" ] || [ -f "$FAUX/arrete" ] || return 0 # le site marchait avant la mise à jour
  [ -f "$FAUX/base_restauree" ] && return 0
  [ -f "$FAUX/arrete" ] && return 1
  panne base && return 1
  if panne migration; then [ "$en_place" = "$ancienne" ] && [ -f "$FAUX/debloquee" ]; return; fi
  if panne demarrage; then [ "$en_place" = "$ancienne" ]; return; fi
}
if [ "$1" != compose ]; then
  case "$1 $2" in
    "image inspect") shift 2; for image in "$@"; do grep -qx "\${image##*:}" "$FAUX/images" || exit 1; done ;;
    "inspect -f") case "$3" in
      *Config.Image*) echo "Convoi-api:$en_place" ;;
      *RestartCount*) echo x >> "$FAUX/arrets"; if repond && ! panne muette; then echo 5; else wc -l < "$FAUX/arrets"; fi ;; # 5 : arrêts d'une panne passée
      *)
      # Démarrage lent de la nouvelle version : 100 contrôles sans réponse (« longue » : la base est en cours de modification ; « muette » : non)
      if [ "$en_place" != "$ancienne" ] && { panne longue || panne muette; }; then
        echo x >> "$FAUX/controles"
        if panne longue && [ "$(wc -l < "$FAUX/controles")" -gt 100 ]; then echo healthy; else echo starting; fi
      elif repond; then echo healthy; else echo starting; fi ;;
    esac ;;
  esac
  exit 0
fi
shift 5
case "$*" in
  "ps -aq api") echo conteneur ;;
  "ps -q --status running caddy") [ -f "$FAUX/caddy_arrete" ] || echo conteneur ;;
  *"SELECT count(*) FROM _prisma_migrations"*) if panne longue; then echo 1; else echo 0; fi ;;
  "pull --quiet postgres caddy") panne construction && exit 1; exit 0 ;;
  "run --rm --no-deps -T caddy caddy validate"*) panne caddy && exit 1; exit 0 ;;
  *"finished_at IS NOT NULL"*) cat "$FAUX/migrations" 2>/dev/null ;;
  build*) panne coupure && kill -KILL "$PPID"; panne construction && exit 1; note "construire $CONVOI_VERSION"; echo "$CONVOI_VERSION" >> "$FAUX/images" ;;
  "exec -T api node -e fetch"*) repond; exit ;;
  "up -d postgres") ;;
  "up -d"*) note "lancer $CONVOI_VERSION"; echo "$CONVOI_VERSION" > "$FAUX/image"; touch "$FAUX/lance"; rm -f "$FAUX/arrete" ;;
  "stop api") note "arreter" ;;
  *"migration_name"*) if panne migration && [ "$en_place" != "$ancienne" ] && [ ! -f "$FAUX/debloquee" ]; then echo 20990101000000_fausse; fi ;;
  *"migrate resolve --rolled-back 20990101000000_fausse") note "debloquer $CONVOI_VERSION"; touch "$FAUX/debloquee" ;;
  *"/outils/sauvegarder.sh avant-mise-a-jour") panne sauvegarde && exit 1; note "sauvegarder" ;;
  *"--tag avant-mise-a-jour"*) echo '[{"time":"2026-12-23T21:47:05.123+01:00","id":"ab12cd34ef","short_id":"ab12cd34"}]' ;;
  *"/outils/restaurer.sh remise "*) note "restaurer \${*: -1} avec $CONVOI_VERSION"; touch "$FAUX/base_restauree" ;;
esac
exit 0
`;

/** Un dépôt d'origine, un serveur à l'ancienne version, et une nouvelle version publiée. */
function serveur(panne = '') {
  const dossier = mkdtempSync(join(tmpdir(), 'convoi-maj-'));
  temporaires.push(dossier);
  const [origine, site, faux, outils] = ['origine', 'site', 'faux', 'outils'].map((nom) => join(dossier, nom));
  const git = (ou, ...args) => execFileSync('git', ['-C', ou, '-c', 'user.name=essai', '-c', 'user.email=essai@invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(faux); mkdirSync(outils); mkdirSync(origine);
  git(origine, 'init', '-q', '-b', 'main');
  for (const nom of ['production.sh', 'docker-compose.prod.yml']) copyFileSync(join(RACINE, nom), join(origine, nom));
  writeFileSync(join(origine, '.gitignore'), '.env.production\ndeploiement/etat/\n');
  const publier = (texte) => { writeFileSync(join(origine, 'version.txt'), texte); git(origine, 'add', '-A'); git(origine, 'commit', '-qm', texte); return git(origine, 'rev-parse', '--short=10', 'HEAD'); };
  const ancienne = publier('ancienne');
  git(dossier, 'clone', '-q', origine, site);
  writeFileSync(join(site, '.env.production'), 'CONVOI_BRANCHE=main\n', { mode: 0o600 });
  const nouvelle = publier('nouvelle');
  for (const [nom, texte] of Object.entries({ panne, ancienne, image: ancienne, images: `${ancienne}\n`, appels: '' })) writeFileSync(join(faux, nom), texte);
  writeFileSync(join(outils, 'docker'), DOCKER, { mode: 0o755 });
  writeFileSync(join(outils, 'sleep'), '#!/bin/sh\n', { mode: 0o755 }); // les attentes ne durent pas
  writeFileSync(join(outils, 'df'), '#!/bin/sh\necho Avail\necho 50000000\n', { mode: 0o755 });
  const lancer = (args, env = {}) => {
    const { CONVOI_OUI, ...propre } = process.env;
    const r = spawnSync('bash', [join(site, 'production.sh'), ...args], { encoding: 'utf8', input: '', env: { ...propre, FAUX: faux, PATH: `${outils}:${process.env.PATH}`, ...env } });
    return { code: r.status, texte: r.stdout + r.stderr };
  };
  return {
    ancienne, nouvelle, lancer, publier,
    /** Comme si la connexion au serveur s'était coupée en pleine installation : la nouvelle version n'a pas été notée comme installée. */
    couper: () => writeFileSync(join(site, 'deploiement/etat/version'), ancienne),
    appels: () => readFileSync(join(faux, 'appels'), 'utf8').trim().split('\n').filter(Boolean),
    image: () => readFileSync(join(faux, 'image'), 'utf8').trim(),
    code: () => git(site, 'rev-parse', '--short=10', 'HEAD'),
    reculerOrigine: () => git(origine, 'reset', '-q', '--hard', 'HEAD~1'),
    oublierImages: () => writeFileSync(join(faux, 'images'), ''),
    arreter: () => writeFileSync(join(faux, 'arrete'), ''),
    arreterCaddy: () => writeFileSync(join(faux, 'caddy_arrete'), ''),
    panne: (nom) => writeFileSync(join(faux, 'panne'), nom),
    reglages: (texte) => writeFileSync(join(site, '.env.production'), `CONVOI_BRANCHE=main\n${texte}\n`, { mode: 0o600 }),
    migrations: (...noms) => writeFileSync(join(faux, 'migrations'), `${noms.join('\n')}\n`),
    precedente: () => { const f = join(site, 'deploiement/etat/precedente'); return existsSync(f) ? readFileSync(f, 'utf8').trim() : ''; },
  };
}

describe('./production.sh mettre-a-jour', () => {
  test('tout va bien : construction, puis sauvegarde, puis bascule ; le retour arrière est possible', () => {
    const s = serveur();
    const r = s.lancer(['mettre-a-jour']);
    assert.equal(r.code, 0, r.texte);
    assert.deepEqual(s.appels(), [`construire ${s.nouvelle}`, 'sauvegarder', `lancer ${s.nouvelle}`]);
    assert.deepEqual([s.image(), s.code(), s.precedente()], [s.nouvelle, s.nouvelle, s.ancienne]);

    assert.equal(s.lancer(['retour-arriere'], { CONVOI_OUI: '1' }).code, 0);
    assert.deepEqual([s.image(), s.code(), s.precedente()], [s.ancienne, s.ancienne, '']);
  });

  test("la modification de la base échoue : trace levée, version d'avant remise, aucune donnée remplacée", () => {
    const s = serveur('migration');
    const r = s.lancer(['mettre-a-jour']);
    assert.equal(r.code, 1);
    assert.deepEqual(s.appels(), [`construire ${s.nouvelle}`, 'sauvegarder', `lancer ${s.nouvelle}`, 'arreter', `debloquer ${s.nouvelle}`, `lancer ${s.ancienne}`]);
    assert.deepEqual([s.image(), s.code(), s.precedente()], [s.ancienne, s.ancienne, '']);
    assert.match(r.texte, /de nouveau en place et le site répond/);

    const retour = s.lancer(['retour-arriere'], { CONVOI_OUI: '1' });
    assert.equal(retour.code, 1);
    assert.match(retour.texte, /la version d'avant \([0-9a-f]{10}\) est déjà en place/);
  });

  test("le nouveau logiciel ne démarre pas : version d'avant remise, sans toucher à la base", () => {
    const s = serveur('demarrage');
    assert.equal(s.lancer(['mettre-a-jour']).code, 1);
    assert.deepEqual(s.appels().slice(-1), [`lancer ${s.ancienne}`]);
    assert.ok(!s.appels().some((a) => /debloquer|restaurer/.test(a)));
    assert.equal(s.image(), s.ancienne);
  });

  test("même l'ancienne version ne démarre plus : la sauvegarde d'avant est remise, avec accord seulement", () => {
    const sans = serveur('base');
    const refus = sans.lancer(['mettre-a-jour']);
    assert.equal(refus.code, 1);
    assert.match(refus.texte, /\.\/production\.sh restaurer ab12cd34/, 'la commande exacte est écrite');
    assert.ok(!sans.appels().some((a) => a.startsWith('restaurer')), 'rien n’est remplacé sans accord');

    // Relancer une commande au hasard ne dit jamais « tout va bien » tant que le site est arrêté : la sauvegarde à remettre est rappelée
    const retour = sans.lancer(['retour-arriere'], { CONVOI_OUI: '1' });
    assert.equal(retour.code, 1);
    assert.match(retour.texte, /le site ne répond pas\. .*\.\/production\.sh restaurer ab12cd34/);
    assert.doesNotMatch(retour.texte, /déjà en place/);
    // Relancer la mise à jour ne sauvegarde pas la base abîmée par-dessus la bonne, même en répondant OUI
    const relance = sans.lancer(['mettre-a-jour'], { CONVOI_OUI: '1' });
    assert.equal(relance.code, 1);
    assert.match(relance.texte, /\.\/production\.sh restaurer ab12cd34/);
    assert.equal(sans.appels().filter((a) => a === 'sauvegarder').length, 1);
    assert.match(refus.texte, /23\/12\/2026 à 21:47/, 'la date de la sauvegarde est écrite avant de remplacer les données');
    assert.equal(sans.lancer(['restaurer', 'ab12cd34'], { CONVOI_OUI: '1' }).code, 0);
    assert.doesNotMatch(sans.lancer(['retour-arriere'], { CONVOI_OUI: '1' }).texte, /restaurer/, 'une fois remise, elle n’est plus proposée');

    const avec = serveur('base');
    const r = avec.lancer(['mettre-a-jour'], { CONVOI_OUI: '1' });
    assert.equal(r.code, 1, 'la mise à jour reste signalée comme échouée');
    assert.ok(avec.appels().includes(`restaurer ab12cd34 avec ${avec.ancienne}`), avec.appels().join('\n'));
    assert.match(r.texte, /de nouveau en place et le site répond/);
    assert.deepEqual([avec.image(), avec.code()], [avec.ancienne, avec.ancienne]);
  });

  for (const etape of ['construction', 'sauvegarde']) {
    test(`échec avant la bascule (${etape}) : le site n'est pas touché`, () => {
      const s = serveur(etape);
      const r = s.lancer(['mettre-a-jour']);
      assert.equal(r.code, 1);
      assert.match(r.texte, /tourne toujours/);
      assert.ok(!s.appels().some((a) => /lancer|arreter/.test(a)));
      assert.deepEqual([s.image(), s.code(), s.precedente()], [s.ancienne, s.ancienne, '']);
    });
  }

  test('mise à jour coupée en plein milieu (connexion au serveur perdue) : le retour arrière lève la trace et remet le site', () => {
    const s = serveur();
    s.lancer(['mettre-a-jour']);
    assert.deepEqual([s.lancer(['mettre-a-jour']).code, /Déjà à jour/.test(s.lancer(['mettre-a-jour']).texte)], [0, true]);
    s.couper();
    s.panne('migration'); // comme si le script s'était arrêté juste après la bascule, la modification de la base ayant échoué
    const encore = s.lancer(['mettre-a-jour']);
    assert.equal(encore.code, 1, 'relancer la mise à jour ne dit pas « Déjà à jour » quand le site est arrêté');
    assert.doesNotMatch(encore.texte, /Déjà à jour/);
    assert.match(encore.texte, /le site ne répond pas\. .*\.\/production\.sh retour-arriere/);
    const r = s.lancer(['retour-arriere'], { CONVOI_OUI: '1' });
    assert.equal(r.code, 0, r.texte);
    assert.deepEqual(s.appels().slice(-3), ['arreter', `debloquer ${s.nouvelle}`, `lancer ${s.ancienne}`]);
    assert.equal(s.image(), s.ancienne);
  });

  test('site arrêté pour une autre raison, après une mise à jour réussie : « demarrer » est conseillé, jamais une sauvegarde', () => {
    const s = serveur();
    assert.equal(s.lancer(['mettre-a-jour']).code, 0);
    s.arreter();
    const encore = s.lancer(['mettre-a-jour'], { CONVOI_OUI: '1' });
    assert.equal(encore.code, 1);
    assert.match(encore.texte, /\.\/production\.sh demarrer/);
    assert.doesNotMatch(encore.texte, /restaurer|retour-arriere/);
    // Une nouvelle version est publiée pendant la panne : rien ne s'installe sans accord, et la sauvegarde d'avant n'est pas remplacée
    s.publier('suivante');
    const suivante = s.lancer(['mettre-a-jour']);
    assert.equal(suivante.code, 1);
    assert.match(suivante.texte, /remettez-le en marche avant.*demarrer[\s\S]*Abandon/);
    assert.equal(s.appels().filter((a) => a === 'sauvegarder').length, 1);
  });

  test('serveur web seul arrêté : jamais « Déjà à jour »', () => {
    const s = serveur();
    assert.equal(s.lancer(['mettre-a-jour']).code, 0);
    s.arreterCaddy();
    const encore = s.lancer(['mettre-a-jour']);
    assert.equal(encore.code, 1);
    assert.doesNotMatch(encore.texte, /Déjà à jour/);
    assert.match(encore.texte, /\.\/production\.sh demarrer/);
  });

  test('longue modification de la base : attendue et annoncée ; sans modification en cours, l’attente s’arrête à deux minutes', () => {
    const longue = serveur('longue');
    const r = longue.lancer(['mettre-a-jour']);
    assert.equal(r.code, 0, r.texte);
    assert.match(r.texte, /en cours de modification/);
    assert.equal(longue.image(), longue.nouvelle);

    const muette = serveur('muette');
    assert.equal(muette.lancer(['mettre-a-jour']).code, 1);
    assert.equal(muette.image(), muette.ancienne);
  });

  test('connexion perdue pendant la construction : la commande suivante annule la mise à jour, le site garde sa version', () => {
    const s = serveur('coupure');
    assert.notEqual(s.lancer(['mettre-a-jour']).code, 0);
    assert.deepEqual([s.image(), s.code()], [s.ancienne, s.nouvelle], 'le code est en avance sur le site');
    s.panne('');
    const r = s.lancer(['demarrer']);
    assert.equal(r.code, 0, r.texte);
    assert.match(r.texte, /a été coupée avant l'installation : elle est annulée/);
    assert.deepEqual([s.image(), s.code()], [s.ancienne, s.ancienne]);
    // La mise à jour peut alors être refaite normalement
    assert.equal(s.lancer(['mettre-a-jour']).code, 0);
    assert.deepEqual([s.image(), s.precedente()], [s.nouvelle, s.ancienne]);
  });

  test('« demarrer » sans Internet : la version déjà construite est lancée ; jamais construite : refus clair', () => {
    const s = serveur('construction');
    const r = s.lancer(['demarrer']);
    assert.equal(r.code, 0, r.texte);
    assert.match(r.texte, /version déjà construite est utilisée/);
    assert.deepEqual(s.appels(), [`lancer ${s.ancienne}`]);
    s.oublierImages();
    assert.match(s.lancer(['demarrer']).texte, /ERREUR : Construction impossible/);
  });

  test('réglages refusés avant tout démarrage : heure et durées des sauvegardes, serveur web', () => {
    const s = serveur();
    for (const [texte, attendu] of [['BACKUP_TIME=2h30', /BACKUP_TIME/], ['BACKUP_TIME=25:00', /BACKUP_TIME/], ['BACKUP_KEEP_DAYS=0', /BACKUP_KEEP_DAYS/], ['BACKUP_KEEP_DAYS_LOCAL=sept', /BACKUP_KEEP_DAYS_LOCAL/]]) {
      s.reglages(texte);
      const r = s.lancer(['verifier']);
      assert.equal(r.code, 1, texte);
      assert.match(r.texte, attendu);
    }
    s.reglages("BACKUP_TIME='03:15'\nBACKUP_KEEP_DAYS=30");
    assert.equal(s.lancer(['verifier']).code, 0);
    s.panne('caddy');
    assert.match(s.lancer(['mettre-a-jour']).texte, /serveur web refusé[\s\S]*Rien n'a changé/);
    assert.equal(s.image(), s.ancienne);
  });

  test('la version « valide » est en retard sur celle en place : rien ne s’installe', () => {
    const s = serveur();
    s.lancer(['mettre-a-jour']);
    s.reculerOrigine();
    const r = s.lancer(['mettre-a-jour']);
    assert.equal(r.code, 1);
    assert.match(r.texte, /plus récente que la dernière version validée/);
    assert.equal(s.image(), s.nouvelle);
  });

  test('retour arrière : prévient quand la base a été modifiée depuis', () => {
    const s = serveur();
    s.lancer(['mettre-a-jour']);
    s.migrations('20261224190000_nouvelle');
    const r = s.lancer(['retour-arriere'], { CONVOI_OUI: '1' });
    assert.equal(r.code, 0, r.texte);
    assert.match(r.texte, /ATTENTION : la base a été modifiée depuis .* \(1 modification/);
  });

  test('mise à jour coupée et base abîmée : la sauvegarde est remise avec le logiciel d’avant, pas avec celui qui l’a abîmée', () => {
    const s = serveur();
    s.lancer(['mettre-a-jour']);
    s.couper();
    s.panne('base');
    const r = s.lancer(['retour-arriere'], { CONVOI_OUI: '1' });
    assert.equal(r.code, 0, r.texte);
    assert.ok(s.appels().includes(`restaurer ab12cd34 avec ${s.ancienne}`), s.appels().join('\n'));
    assert.deepEqual([s.image(), s.code()], [s.ancienne, s.ancienne]);
  });

  test('retour arrière avec les données : la sauvegarde est remise avec le logiciel d’avant', () => {
    const s = serveur();
    s.lancer(['mettre-a-jour']);
    assert.equal(s.lancer(['retour-arriere', '--avec-base'], { CONVOI_OUI: '1' }).code, 0);
    assert.deepEqual(s.appels().slice(-3), ['arreter', `restaurer ab12cd34 avec ${s.ancienne}`, `lancer ${s.ancienne}`]);
    assert.deepEqual([s.image(), s.code()], [s.ancienne, s.ancienne]);
  });
});

test('vraie base : une modification ratée est annulée en entier, et la version d’avant redémarre une fois la trace levée', async () => {
  const url = DATABASE_URL.replace(/schema=\w+/, `schema=maj_${run}`);
  const schema = `maj_${run}`;
  assert.ok(url.includes(schema));
  const dossier = mkdtempSync(join(tmpdir(), 'convoi-prisma-'));
  temporaires.push(dossier);
  cpSync(join(SERVEUR, 'prisma'), join(dossier, 'prisma'), { recursive: true });
  const fausse = join(dossier, 'prisma/migrations/20990101000000_fausse');
  mkdirSync(fausse);
  writeFileSync(join(fausse, 'migration.sql'), 'ALTER TABLE "Truck" ADD COLUMN "essaiRate" INTEGER;\nSELECT 1 / 0;\n');
  const prisma = (version, ...args) => spawnSync('npx', ['prisma', 'migrate', ...args, '--schema', join(version, 'prisma/schema.prisma')], { cwd: SERVEUR, encoding: 'utf8', env: { ...process.env, DATABASE_URL: url } });
  const base = new PrismaClient({ datasourceUrl: url });
  try {
    assert.equal(prisma(SERVEUR, 'deploy').status, 0);
    assert.notEqual(prisma(dossier, 'deploy').status, 0, 'la nouvelle version échoue');
    const bloquee = prisma(SERVEUR, 'deploy');
    assert.notEqual(bloquee.status, 0, "l'ancienne version refuse aussi de démarrer");
    assert.match(bloquee.stdout + bloquee.stderr, /P3009/);
    const ratees = await base.$queryRawUnsafe('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL');
    assert.deepEqual(ratees.map((m) => m.migration_name), ['20990101000000_fausse'], 'la même requête que production.sh');

    assert.equal(prisma(dossier, 'resolve', '--rolled-back', '20990101000000_fausse').status, 0);
    assert.equal(prisma(SERVEUR, 'deploy').status, 0, "l'ancienne version démarre");
    const restes = await base.$queryRawUnsafe(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = '${schema}' AND column_name = 'essaiRate'`);
    assert.equal(restes[0].n, 0, 'aucun reste de la modification ratée');
  } finally {
    await base.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await base.$disconnect();
  }
});
