import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60_000;

/**
 * Essais ratés par compte, en plus de la limite par adresse IP : elle arrête quelqu'un qui essaie depuis de nombreuses adresses.
 * Après 10 échecs en 15 minutes, le compte attend la fin des 15 minutes (que le compte existe ou non : rien n'est révélé).
 * Gardé en mémoire : une seule API tourne, et un redémarrage ne fait que remettre les compteurs à zéro.
 */
@Injectable()
export class LoginGuardService {
  private readonly failures = new Map<string, { count: number; until: number }>();

  check(email: string) {
    const entry = this.current(email);
    if (entry && entry.count >= MAX_FAILURES) {
      const minutes = Math.max(1, Math.ceil((entry.until - Date.now()) / 60_000));
      throw new HttpException(`Trop d'essais pour ce compte : réessayez dans ${minutes} minute${minutes > 1 ? 's' : ''}`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  failed(email: string) {
    if (this.failures.size > 10_000) this.purge();
    const entry = this.current(email) ?? { count: 0, until: Date.now() + WINDOW_MS };
    entry.count += 1;
    this.failures.set(email, entry);
  }

  succeeded(email: string) {
    this.failures.delete(email);
  }

  private current(email: string) {
    const entry = this.failures.get(email);
    if (entry && entry.until <= Date.now()) {
      this.failures.delete(email);
      return undefined;
    }
    return entry;
  }

  private purge() {
    const now = Date.now();
    for (const [email, { until }] of this.failures) if (until <= now) this.failures.delete(email);
  }
}
