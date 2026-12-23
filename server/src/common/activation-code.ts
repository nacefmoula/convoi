import { randomInt } from 'node:crypto';
import { hashPassword } from './password';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O ni 1/I
const CODE_VALIDITY_DAYS = 7;

/** Code à usage unique, valable 7 jours : la personne choisit elle-même son mot de passe à la première connexion. */
export async function newActivationCode() {
  const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return {
    code,
    data: {
      activationCodeHash: await hashPassword(code),
      activationExpiresAt: new Date(Date.now() + CODE_VALIDITY_DAYS * 24 * 3600 * 1000),
    },
  };
}
