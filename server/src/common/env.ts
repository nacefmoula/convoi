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
  return env;
}
