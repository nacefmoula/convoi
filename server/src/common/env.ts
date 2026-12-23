/** Refuse de démarrer si la configuration est incomplète ou faible. */
export function validateEnv(env: Record<string, unknown>) {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL manquant (voir server/.env.example)');

  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    if (String(env[key] ?? '').length < 32) {
      throw new Error(`${key} absent ou trop court (32 caractères minimum, voir server/.env.example)`);
    }
  }
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_ACCESS_SECRET et JWT_REFRESH_SECRET doivent être différents');
  }
  // Démonstration : les e-mails ne doivent jamais partir réellement (Mailpit local uniquement)
  if (!['127.0.0.1', 'localhost'].includes(String(env.SMTP_HOST ?? '127.0.0.1'))) {
    throw new Error('SMTP_HOST : seul Mailpit en local est autorisé dans la version de démonstration');
  }
  // Le jeton Pennylane ne part que chez Pennylane, en HTTPS ; une adresse locale sert aux tests avec une API simulée
  const pennylane = String(env.PENNYLANE_API_URL ?? '');
  if (pennylane && !/^https:\/\/([a-z0-9-]+\.)*pennylane\.com\//.test(pennylane) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(pennylane)) {
    throw new Error('PENNYLANE_API_URL : adresse HTTPS de pennylane.com attendue');
  }
  // Démo en ligne : le mot de passe public ne doit jamais être celui du dépôt, ni un mot de passe faible
  if (env.DEMO_ONLINE === 'true') {
    const password = String(env.DEMO_PASSWORD ?? '');
    if (password.length < 10 || password === 'Demo1234!') {
      throw new Error('DEMO_ONLINE : DEMO_PASSWORD obligatoire (10 caractères minimum, différent de celui du dépôt)');
    }
  }
  return env;
}
