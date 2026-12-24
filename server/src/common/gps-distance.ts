// Distance parcourue d'après une suite de positions GPS (fonction pure : testée sans base).

export interface GpsPoint {
  latitude: number;
  longitude: number;
  recordedAt: Date;
}

/**
 * Zone plausible pour un poids lourd Convoi : la France métropolitaine, avec une marge large sur l'Europe (de l'Islande à la Turquie, de la
 * Méditerranée au cap Nord). Un point hors de ce cadre, dont le (0, 0) d'un GPS qui n'a pas encore de signal, est ignoré.
 * Ni la précision ni les sauts ne sont filtrés ici : le calcul des km s'en charge (`pathKm`).
 */
const EUROPE = { minLat: 34, maxLat: 72, minLon: -25, maxLon: 45 };
export function isPlausible({ latitude, longitude }: Pick<GpsPoint, 'latitude' | 'longitude'>): boolean {
  if (latitude === 0 && longitude === 0) return false;
  return latitude >= EUROPE.minLat && latitude <= EUROPE.maxLat && longitude >= EUROPE.minLon && longitude <= EUROPE.maxLon;
}

const EARTH_RADIUS_KM = 6371;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Distance à vol d'oiseau entre deux points (formule de haversine), en km. */
export function haversineKm(a: Pick<GpsPoint, 'latitude' | 'longitude'>, b: Pick<GpsPoint, 'latitude' | 'longitude'>): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/** Un trou plus long : pause, GPS coupé ou tunnel. On ne devine pas le trajet manquant. */
const MAX_GAP_SECONDS = 10 * 60;
/** Au-delà, la position est aberrante (saut de GPS). */
const MAX_SPEED_KMH = 160;
/** En dessous, c'est du bruit d'un véhicule à l'arrêt. */
const MIN_STEP_KM = 0.015;

/**
 * Km parcourus : somme des segments entre positions consécutives, sans les trous, les sauts et le bruit à l'arrêt.
 * Les positions sont triées ici ; le résultat est arrondi au km (0 si rien d'exploitable).
 */
export function pathKm(points: GpsPoint[]): number {
  const sorted = [...points].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  let km = 0;
  for (let i = 1; i < sorted.length; i++) {
    const seconds = (sorted[i].recordedAt.getTime() - sorted[i - 1].recordedAt.getTime()) / 1000;
    if (seconds <= 0 || seconds > MAX_GAP_SECONDS) continue;
    const step = haversineKm(sorted[i - 1], sorted[i]);
    if (step < MIN_STEP_KM || (step / seconds) * 3600 > MAX_SPEED_KMH) continue;
    km += step;
  }
  return Math.round(km);
}

/** Distance à vol d'oiseau perdue dans les trous : au-delà de 2 km ET de 5 % du trajet, le relevé est incomplet. */
const MISSING_KM = 2;
const MISSING_SHARE = 0.05;
/** GPS absent plus de 10 minutes, distance perdue inconnue (départ, arrivée, ou retour au même endroit) : admis si le relevé atteint 90 % des km prévus. */
const EXPECTED_SHARE = 0.9;

/** Pause demandée par le conducteur : le suivi s'arrête, c'est voulu. `endedAt` vide : pause en cours. */
export interface Pause {
  startedAt: Date;
  endedAt: Date | null;
}

/**
 * Km relevés d'une mission, et si l'on peut s'y fier. `partial` : le GPS a été coupé pendant que le camion roulait ; les km sont alors
 * trop faibles et ne doivent pas passer pour le réel. Un trou sans déplacement (téléphone éteint pendant une pause) ne fausse rien,
 * sauf si les km prévus sont loin d'être atteints : le camion a pu partir et revenir au même endroit pendant ce temps. Un trou couvert
 * par la touche « Pause » s'explique, lui : seul un camion retrouvé ailleurs le rend suspect.
 */
export function missionPath(points: GpsPoint[], from: Date, to: Date, plannedKm: number | null, pauses: Pause[] = []): { km: number; partial: boolean } {
  const km = pathKm(points);
  if (!points.length) return { km, partial: false };
  const sorted = [...points].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const paused = (a: Date, b: Date) =>
    pauses.reduce((sum, p) => sum + Math.max(0, Math.min((p.endedAt ?? to).getTime(), b.getTime()) - Math.max(p.startedAt.getTime(), a.getTime())), 0);
  const gap = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 1000 > MAX_GAP_SECONDS;
  const unexplained = (a: Date, b: Date) => (b.getTime() - a.getTime() - paused(a, b)) / 1000 > MAX_GAP_SECONDS;
  let missing = 0;
  let cut = false;
  for (let i = 1; i < sorted.length; i++) {
    const [before, after] = [sorted[i - 1], sorted[i]];
    if (!gap(before.recordedAt, after.recordedAt)) continue;
    cut ||= unexplained(before.recordedAt, after.recordedAt);
    missing += haversineKm(before, after);
  }
  const holes = missing > MISSING_KM && missing > MISSING_SHARE * (km + missing);
  const ends = unexplained(from, sorted[0].recordedAt) || unexplained(sorted.at(-1)!.recordedAt, to);
  const short = plannedKm === null ? ends : (cut || ends) && km < EXPECTED_SHARE * plannedKm;
  return { km, partial: holes || short };
}
