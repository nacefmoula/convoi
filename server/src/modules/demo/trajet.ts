/** Trajet fictif Lyon → Dijon (A6), pour que la carte live ait quelque chose à montrer. */
const WAYPOINTS: [number, number][] = [
  [45.764, 4.8357], // Lyon
  [45.989, 4.719], // Villefranche-sur-Saône
  [46.3069, 4.8287], // Mâcon
  [46.564, 4.912], // Tournus
  [46.7808, 4.8537], // Chalon-sur-Saône
  [47.026, 4.84], // Beaune
  [47.137, 4.95], // Nuits-Saint-Georges
  [47.322, 5.0415], // Dijon
];

export const STEP_SECONDS = 10;
const SPEED_KMH = 80;
/** Part du trajet déjà parcourue au lancement. */
export const DONE_SHARE = 0.6;

/** Identifiants fixes des éléments de démonstration. */
export const DEMO_SESSION_ID = '00000000-0000-4000-8000-000000003002';

/** Une position toutes les 10 secondes le long du trajet. */
export function route() {
  const points: { latitude: number; longitude: number; heading: number; speedKmh: number }[] = [];
  for (let i = 1; i < WAYPOINTS.length; i++) {
    const [lat1, lon1] = WAYPOINTS[i - 1];
    const [lat2, lon2] = WAYPOINTS[i];
    const north = (lat2 - lat1) * 111; // km
    const east = (lon2 - lon1) * 111 * Math.cos((lat1 * Math.PI) / 180);
    const steps = Math.ceil(Math.hypot(north, east) / ((SPEED_KMH * STEP_SECONDS) / 3600));
    const heading = Math.round(((Math.atan2(east, north) * 180) / Math.PI + 360) % 360);
    for (let step = 0; step < steps; step++) {
      const ratio = step / steps;
      points.push({
        latitude: lat1 + (lat2 - lat1) * ratio,
        longitude: lon1 + (lon2 - lon1) * ratio,
        heading,
        speedKmh: SPEED_KMH,
      });
    }
  }
  const [latitude, longitude] = WAYPOINTS[WAYPOINTS.length - 1];
  points.push({ latitude, longitude, heading: 0, speedKmh: 0 });
  return points;
}
