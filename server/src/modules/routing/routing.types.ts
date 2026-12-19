/** Un point sur la carte (WGS84). */
export interface GeoPoint {
  lat: number;
  lon: number;
  /** Adresse reconnue par le géocodeur, telle qu'il l'écrit (« 12 Rue des Entrepôts 21000 Dijon »). */
  label: string;
}

/** Un trajet routier entre deux points. */
export interface RoadRoute {
  distanceM: number;
  durationS: number;
}

/** Service injoignable, trop lent, ou réponse inattendue. */
export class ServiceUnavailableError extends Error {
  constructor(
    message: string,
    readonly timedOut = false,
  ) {
    super(message);
  }
}

/** Transforme une adresse en point. Remplaçable (autre service, autre pays). */
export interface Geocoder {
  readonly name: string;
  /** `null` : adresse introuvable. Lève `ServiceUnavailableError` si le service ne répond pas. */
  geocode(address: string, signal: AbortSignal): Promise<GeoPoint | null>;
}

/** Calcule un itinéraire routier. Remplaçable : OSRM pour la démonstration, OpenRouteService (poids lourd) en production. */
export interface RouteProvider {
  readonly name: string;
  /** `null` : aucun itinéraire entre ces deux points (île, point hors route...). */
  route(from: GeoPoint, to: GeoPoint, signal: AbortSignal): Promise<RoadRoute | null>;
}
