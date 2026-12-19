import { asUnavailable } from './adresse-geocoder';
import { GeoPoint, RoadRoute, RouteProvider, ServiceUnavailableError } from './routing.types';

/** Serveur public d'OSRM : pour la démonstration seulement (profil voiture, aucune garantie de service). */
export const DEFAULT_OSRM_URL = 'https://router.project-osrm.org';
export const DEFAULT_ORS_URL = 'https://api.openrouteservice.org';

const HEADERS = { Accept: 'application/json', 'User-Agent': 'transport-prix-de-revient' };

export class OsrmProvider implements RouteProvider {
  readonly name = 'OSRM (serveur public)';

  constructor(private readonly baseUrl = DEFAULT_OSRM_URL) {}

  async route(from: GeoPoint, to: GeoPoint, signal: AbortSignal): Promise<RoadRoute | null> {
    const url = new URL(`/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}`, this.baseUrl);
    url.searchParams.set('overview', 'false');
    let body: { code?: string; routes?: { distance?: unknown; duration?: unknown }[] } | null;
    try {
      const response = await fetch(url, { headers: HEADERS, signal });
      // OSRM répond 400 « NoRoute » quand aucun itinéraire n'existe
      if (response.status === 400 || response.status === 404) {
        body = (await response.json().catch(() => null)) as typeof body;
        if (body?.code === 'NoRoute') return null;
        throw new ServiceUnavailableError(`Itinéraire : réponse ${response.status}`);
      }
      if (!response.ok) throw new ServiceUnavailableError(`Itinéraire : réponse ${response.status}`);
      body = (await response.json()) as typeof body;
    } catch (error) {
      throw asUnavailable(error, 'Le service d’itinéraires ne répond pas');
    }
    if (body?.code === 'NoRoute') return null;
    const route = body?.routes?.[0];
    if (body?.code !== 'Ok' || typeof route?.distance !== 'number' || typeof route.duration !== 'number') {
      throw new ServiceUnavailableError('Itinéraire : réponse inattendue');
    }
    return { distanceM: route.distance, durationS: route.duration };
  }
}

/**
 * OpenRouteService, profil poids lourd (`driving-hgv`) : prévu pour la production. Demande une clé (`ORS_API_KEY`),
 * lue dans l'environnement, jamais dans le dépôt.
 */
export class OpenRouteServiceProvider implements RouteProvider {
  readonly name = 'OpenRouteService (poids lourd)';

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = DEFAULT_ORS_URL,
  ) {}

  async route(from: GeoPoint, to: GeoPoint, signal: AbortSignal): Promise<RoadRoute | null> {
    let body: { routes?: { summary?: { distance?: unknown; duration?: unknown } }[] } | null;
    try {
      const response = await fetch(new URL('/v2/directions/driving-hgv', this.baseUrl), {
        method: 'POST',
        headers: { ...HEADERS, 'Content-Type': 'application/json', Authorization: this.apiKey },
        body: JSON.stringify({ coordinates: [[from.lon, from.lat], [to.lon, to.lat]], units: 'm' }),
        signal,
      });
      // 404 : aucun itinéraire routable entre ces points
      if (response.status === 404) return null;
      if (!response.ok) throw new ServiceUnavailableError(`Itinéraire : réponse ${response.status}`);
      body = (await response.json()) as typeof body;
    } catch (error) {
      throw asUnavailable(error, 'Le service d’itinéraires ne répond pas');
    }
    const summary = body?.routes?.[0]?.summary;
    if (typeof summary?.distance !== 'number' || typeof summary.duration !== 'number') throw new ServiceUnavailableError('Itinéraire : réponse inattendue');
    return { distanceM: summary.distance, durationS: summary.duration };
  }
}
