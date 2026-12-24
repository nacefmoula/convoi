import { baseUrl } from '../../common/text-key';
import { GeoPoint, Geocoder, ServiceUnavailableError } from './routing.types';

/**
 * Géocodage de la Géoplateforme (IGN, Base Adresse Nationale) : gratuit, sans clé, adresses françaises. Il remplace l'API Adresse de
 * data.gouv.fr, dont l'arrêt est annoncé ; les réponses ont la même forme.
 */
export const DEFAULT_GEOCODER_URL = 'https://data.geopf.fr/geocodage';
/** En dessous, la correspondance est trop incertaine pour y fonder un calcul de km. */
const MIN_SCORE = 0.4;

export class AdresseGeocoder implements Geocoder {
  readonly name = 'Géoplateforme (IGN)';

  constructor(private readonly baseUrl = DEFAULT_GEOCODER_URL) {}

  async geocode(address: string, signal: AbortSignal): Promise<GeoPoint | null> {
    const url = new URL(`${baseUrl(this.baseUrl)}/search/`);
    url.searchParams.set('q', address);
    url.searchParams.set('limit', '1');
    let body: unknown;
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'transport-prix-de-revient' }, signal });
      if (!response.ok) throw new ServiceUnavailableError(`Géocodage : réponse ${response.status}`);
      body = await response.json();
    } catch (error) {
      throw asUnavailable(error, 'Le service d’adresses ne répond pas');
    }
    const feature = (body as { features?: { geometry?: { coordinates?: unknown }; properties?: { label?: unknown; score?: unknown } }[] } | null)?.features?.[0];
    if (!feature) return null;
    const [lon, lat] = Array.isArray(feature.geometry?.coordinates) ? (feature.geometry.coordinates as unknown[]) : [];
    if (typeof lon !== 'number' || typeof lat !== 'number') throw new ServiceUnavailableError('Géocodage : réponse inattendue');
    if (typeof feature.properties?.score === 'number' && feature.properties.score < MIN_SCORE) return null;
    return { lat, lon, label: typeof feature.properties?.label === 'string' ? feature.properties.label : address };
  }
}

/** Délai dépassé, coupure réseau ou réponse illisible : le formulaire reste utilisable. */
export function asUnavailable(error: unknown, message: string): ServiceUnavailableError {
  if (error instanceof ServiceUnavailableError) return error;
  const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
  return new ServiceUnavailableError(message, timedOut);
}
