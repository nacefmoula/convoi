import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { networkOf } from '../../common/network';

const WINDOW_MS = 15 * 60_000;
/** Échecs permis pour un compte depuis une même connexion Internet. */
const MAX_FROM_ONE_NETWORK = 10;
/** Échecs permis pour un compte, toutes connexions confondues : quelqu'un qui essaie depuis de très nombreuses adresses. */
const MAX_FOR_ACCOUNT = 100;

/**
 * Essais ratés par compte, en plus de la limite par adresse IP (`LoginThrottlerGuard`).
 * - 10 échecs en 15 minutes depuis une même connexion : cette connexion attend, le vrai titulaire du compte se connecte depuis la sienne.
 *   Un inconnu ne peut donc pas empêcher quelqu'un de travailler en se trompant exprès dix fois.
 * - 100 échecs en 15 minutes au total : seules les connexions d'où le compte s'est déjà ouvert (`known`) passent encore.
 * Le compte existe ou non : même réponse, rien n'est révélé.
 * Gardé en mémoire : une seule API tourne, et un redémarrage ne fait que remettre les compteurs à zéro.
 */
@Injectable()
export class LoginGuardService {
  private readonly failures = new Map<string, { count: number; until: number }>();

  /** `known` : cette connexion a-t-elle déjà ouvert ce compte ? Demandé seulement quand le compte est attaqué. */
  async check(email: string, ip: string | null, known: () => Promise<boolean> = () => Promise.resolve(false)) {
    this.refuse(this.current(pair(email, ip)), MAX_FROM_ONE_NETWORK);
    const account = this.current(email);
    if (account && account.count >= MAX_FOR_ACCOUNT && !(await known())) this.refuse(account, MAX_FOR_ACCOUNT);
  }

  /** Vrai si cet échec est celui qui bloque la connexion. */
  failed(email: string, ip: string | null): boolean {
    if (this.failures.size > 20_000) this.purge();
    this.add(email);
    return this.add(pair(email, ip)) === MAX_FROM_ONE_NETWORK;
  }

  /** Une connexion réussie efface les échecs de cette adresse ; ceux des autres adresses restent comptés. */
  succeeded(email: string, ip: string | null) {
    this.failures.delete(pair(email, ip));
  }

  private refuse(entry: { count: number; until: number } | undefined, limit: number) {
    if (!entry || entry.count < limit) return;
    const minutes = Math.max(1, Math.ceil((entry.until - Date.now()) / 60_000));
    throw new HttpException(`Trop d'essais pour ce compte : réessayez dans ${minutes} minute${minutes > 1 ? 's' : ''}`, HttpStatus.TOO_MANY_REQUESTS);
  }

  private add(key: string): number {
    const entry = this.current(key) ?? { count: 0, until: Date.now() + WINDOW_MS };
    entry.count += 1;
    this.failures.set(key, entry);
    return entry.count;
  }

  private current(key: string) {
    const entry = this.failures.get(key);
    if (entry && entry.until <= Date.now()) {
      this.failures.delete(key);
      return undefined;
    }
    return entry;
  }

  private purge() {
    const now = Date.now();
    for (const [key, { until }] of this.failures) if (until <= now) this.failures.delete(key);
  }
}

const pair = (email: string, ip: string | null) => `${email}|${networkOf(ip)}`;
