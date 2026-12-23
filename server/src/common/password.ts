import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { DEMO_DEFAULT_PASSWORD, isProduction } from './env';

// scrypt est intégré à Node : aucune dépendance à compiler
const scryptAsync = promisify(scrypt) as (secret: string, salt: Buffer, length: number) => Promise<Buffer>;

export async function hashPassword(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(secret, salt, 64);
  return `scrypt:${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(secret: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const key = await scryptAsync(secret, Buffer.from(salt, 'hex'), expected.length);
  return timingSafeEqual(key, expected);
}

/**
 * Règle des mots de passe : 8 caractères au moins, avec 3 des 4 familles (minuscule, majuscule, chiffre, autre signe). C'est la règle conseillée
 * par la CNIL quand les essais sont limités, ce que fait `LoginGuardService`. Le mot de passe de démonstration est refusé en production.
 * Renvoie le message à afficher, ou `null` si le mot de passe convient.
 */
export function passwordProblem(password: string): string | null {
  const families = [/\p{Ll}/u, /\p{Lu}/u, /\d/, /[^\p{L}\d]/u].filter((family) => family.test(password)).length;
  if (password.length < 8 || families < 3) {
    return 'Mot de passe trop simple : 8 caractères au moins, avec trois de ces quatre sortes : minuscule, majuscule, chiffre, signe';
  }
  if (isProduction() && password === DEMO_DEFAULT_PASSWORD) return 'Ce mot de passe est celui de la démonstration : choisissez-en un autre';
  return null;
}
