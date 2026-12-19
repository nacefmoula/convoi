import { Injectable, Logger } from '@nestjs/common';
import { AdresseGeocoder } from './adresse-geocoder';
import { OpenRouteServiceProvider, OsrmProvider } from './route-providers';
import { GeoPoint, Geocoder, RouteProvider, ServiceUnavailableError } from './routing.types';

/** Délai maximal de tout le calcul (géocodage des deux adresses et itinéraire). */
const DEFAULT_TIMEOUT_MS = 5_000;
/** Un trajet déjà calculé est gardé 30 jours (les routes ne changent pas d'un jour à l'autre). */
const CACHE_TTL_MS = 30 * 86_400_000;
const CACHE_MAX = 1_000;
/** Protège les serveurs publics : au-delà, on demande de saisir les km à la main. */
const MAX_LOOKUPS_PER_MINUTE = 30;

export type RouteEstimate =
  | {
      ok: true;
      /** Km de l'aller, arrondis au kilomètre. */
      km: number;
      durationMinutes: number;
      from: string;
      to: string;
      provider: string;
      /** Résultat repris du cache : aucun appel aux services externes. */
      cached: boolean;
      /** Les péages ne sont jamais calculés. */
      tollsIncluded: false;
    }
  | { ok: false; reason: 'NOT_FOUND' | 'NO_ROUTE' | 'UNAVAILABLE' | 'TIMEOUT' | 'BUSY'; message: string };

/** Clé de cache : adresses sans casse, accents ni espaces superflus. */
export const normalizeAddress = (address: string) =>
  address.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Kilomètres d'un trajet à partir de deux adresses. ESTIMATION : une distance d'itinéraire n'est pas le relevé réel
 * (le GPS du conducteur reste la référence pour les km réels), et les péages ne sont pas calculés.
 * Jamais bloquant : une panne, un délai dépassé ou une adresse introuvable donnent une réponse `ok: false` avec un message clair.
 */
@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);
  private readonly geocoder: Geocoder = new AdresseGeocoder(process.env.GEOCODER_URL || undefined);
  private readonly provider: RouteProvider = process.env.ORS_API_KEY
    ? new OpenRouteServiceProvider(process.env.ORS_API_KEY, process.env.ORS_URL || undefined)
    : new OsrmProvider(process.env.ROUTING_URL || undefined);
  private readonly timeoutMs = Number(process.env.ROUTING_TIMEOUT_MS) > 0 ? Number(process.env.ROUTING_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;

  private readonly routes = new Map<string, { at: number; value: Extract<RouteEstimate, { ok: true }> }>();
  private readonly points = new Map<string, { at: number; value: GeoPoint }>();
  private lookups: number[] = [];

  async estimate(origin: string, destination: string): Promise<RouteEstimate> {
    const key = `${normalizeAddress(origin)}>${normalizeAddress(destination)}`;
    const known = fresh(this.routes, key);
    if (known) return { ...known, cached: true };

    if (!this.allowLookup()) {
      return { ok: false, reason: 'BUSY', message: 'Trop de calculs d’itinéraire en peu de temps : réessayez dans une minute, ou saisissez les km.' };
    }
    const signal = AbortSignal.timeout(this.timeoutMs);
    try {
      const [from, to] = [await this.locate(origin, signal), await this.locate(destination, signal)];
      if (!from) return notFound('de départ', origin);
      if (!to) return notFound('d’arrivée', destination);
      const road = await this.provider.route(from, to, signal);
      if (!road) return { ok: false, reason: 'NO_ROUTE', message: 'Aucun itinéraire routier entre ces deux adresses : saisissez les km.' };
      const value = {
        ok: true as const,
        km: Math.round(road.distanceM / 1000),
        durationMinutes: Math.round(road.durationS / 60),
        from: from.label,
        to: to.label,
        provider: this.provider.name,
        cached: false,
        tollsIncluded: false as const,
      };
      remember(this.routes, key, value);
      return value;
    } catch (error) {
      if (!(error instanceof ServiceUnavailableError)) throw error;
      this.logger.warn(`Calcul d'itinéraire impossible : ${error.message}`);
      return error.timedOut
        ? { ok: false, reason: 'TIMEOUT', message: 'Le calcul d’itinéraire est trop long : saisissez les km, ou réessayez plus tard.' }
        : { ok: false, reason: 'UNAVAILABLE', message: 'Le calcul d’itinéraire est indisponible : saisissez les km, ou réessayez plus tard.' };
    }
  }

  /** Une adresse déjà géocodée n'est pas redemandée (les mêmes villes reviennent souvent). */
  private async locate(address: string, signal: AbortSignal): Promise<GeoPoint | null> {
    const key = normalizeAddress(address);
    const known = fresh(this.points, key);
    if (known) return known;
    const point = await this.geocoder.geocode(address, signal);
    if (point) remember(this.points, key, point);
    return point;
  }

  private allowLookup(now = Date.now()) {
    this.lookups = this.lookups.filter((at) => now - at < 60_000);
    if (this.lookups.length >= MAX_LOOKUPS_PER_MINUTE) return false;
    this.lookups.push(now);
    return true;
  }
}

const notFound = (side: string, address: string): RouteEstimate => ({
  ok: false,
  reason: 'NOT_FOUND',
  message: `Adresse ${side} introuvable (« ${address} ») : précisez le numéro, la rue et la ville, ou saisissez les km.`,
});

function fresh<T>(cache: Map<string, { at: number; value: T }>, key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.at > CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function remember<T>(cache: Map<string, { at: number; value: T }>, key: string, value: T) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!); // le plus ancien
  cache.set(key, { at: Date.now(), value });
}
