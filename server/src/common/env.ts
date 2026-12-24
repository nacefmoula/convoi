/** Mode production : `NODE_ENV=production` (posé par l'image Docker). Tout ce qui sert à la démonstration y est refusé. */
export const isProduction = (env: Record<string, unknown> = process.env) => env.NODE_ENV === 'production';

/** Mot de passe des comptes de démonstration, connu de tous : jamais accepté en production. */
export const DEMO_DEFAULT_PASSWORD = 'Demo1234!';

/** Valeur d'exemple, de démonstration ou trop simple : pas un secret. */
const WEAK_SECRET = /a_generer|a_completer|changer|changeme|exemple|example|demo|secret|password|convoi_dev_local/i;
const isWeak = (value: string, length: number) => value.length < length || WEAK_SECRET.test(value) || new Set(value).size < 8;

/** Une variable d'environnement est toujours un texte ; tout le reste compte comme absent. */
const raw = (value: unknown) => (typeof value === 'string' ? value : '');
const text = (value: unknown) => raw(value).trim();
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1', 'mailpit'];

/** Refuse de démarrer si la configuration est incomplète ou faible. */
export function validateEnv(env: Record<string, unknown>) {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL manquant (voir server/.env.example)');

  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    if (raw(env[key]).length < 32) {
      throw new Error(`${key} absent ou trop court (32 caractères minimum, voir server/.env.example)`);
    }
  }
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_ACCESS_SECRET et JWT_REFRESH_SECRET doivent être différents');
  }
  // Le jeton Pennylane ne part que chez Pennylane, en HTTPS ; une adresse locale sert aux tests avec une API simulée
  const pennylane = raw(env.PENNYLANE_API_URL);
  const simulated = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(pennylane) && !isProduction(env);
  if (pennylane && !/^https:\/\/([a-z0-9-]+\.)*pennylane\.com\//.test(pennylane) && !simulated) {
    throw new Error('PENNYLANE_API_URL : adresse HTTPS de pennylane.com attendue');
  }
  if (isProduction(env)) {
    validateProduction(env);
    return env;
  }

  // Démonstration : les e-mails ne doivent jamais partir réellement (Mailpit local uniquement)
  if (!['127.0.0.1', 'localhost'].includes(raw(env.SMTP_HOST ?? '127.0.0.1'))) {
    throw new Error('SMTP_HOST : seul Mailpit en local est autorisé dans la version de démonstration');
  }
  // Démo en ligne : le mot de passe public ne doit jamais être celui du dépôt, ni un mot de passe faible
  if (env.DEMO_ONLINE === 'true') {
    const password = raw(env.DEMO_PASSWORD);
    if (password.length < 10 || password === DEMO_DEFAULT_PASSWORD) {
      throw new Error('DEMO_ONLINE : DEMO_PASSWORD obligatoire (10 caractères minimum, différent de celui du dépôt)');
    }
  }
  return env;
}

/** Toutes les erreurs sont données d'un coup (sans jamais écrire une valeur) : on corrige `.env.production` en une fois. */
function validateProduction(env: Record<string, unknown>) {
  const errors: string[] = [];

  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    if (isWeak(text(env[key]), 32)) errors.push(`${key} : valeur d'exemple ou trop simple`);
  }

  let database: URL | null = null;
  try {
    database = new URL(text(env.DATABASE_URL));
  } catch {
    errors.push('DATABASE_URL : adresse illisible');
  }
  if (database && isWeak(decodeURIComponent(database.password), 16)) {
    errors.push('mot de passe de la base (POSTGRES_PASSWORD) : absent, de démonstration ou trop simple (16 caractères au moins)');
  }

  // Une seule adresse publique, en HTTPS : c'est aussi la seule origine acceptée par l'API
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(text(env.PUBLIC_URL))) {
    errors.push('PUBLIC_URL (DOMAINE) : adresse HTTPS du site attendue, sans barre à la fin');
  }

  for (const key of ['DEMO_ONLINE', 'DEMO_GPS']) {
    if (text(env[key]) === 'true') errors.push(`${key} : réservé à la démonstration`);
  }
  if (text(env.DEMO_PASSWORD)) errors.push('DEMO_PASSWORD : réservé à la démonstration');

  const host = text(env.SMTP_HOST).toLowerCase();
  if (!host || LOCAL_HOSTS.includes(host)) errors.push("SMTP_HOST : serveur d'envoi d'e-mails réel attendu (Mailpit est réservé à la démonstration)");
  if (!Number(env.SMTP_PORT)) errors.push('SMTP_PORT : 587 ou 465 attendu');
  if (!text(env.SMTP_USER)) errors.push('SMTP_USER manquant');
  if (text(env.SMTP_PASSWORD).length < 6 || /a_completer/i.test(text(env.SMTP_PASSWORD))) errors.push('SMTP_PASSWORD manquant');
  if (!/@[a-z0-9-]+\.[a-z.]+/i.test(text(env.MAIL_FROM)) || /@(exemple|example)\./i.test(text(env.MAIL_FROM))) {
    errors.push("MAIL_FROM : adresse d'expédition attendue (celle de l'exemple est à remplacer)");
  }

  if (errors.length) throw new Error(`Configuration de production refusée :\n  - ${errors.join('\n  - ')}`);
}
