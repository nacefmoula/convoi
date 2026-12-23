// Calendrier d'un camion : une journée ne peut être comptée qu'une fois, quel que soit le nombre de missions qui la touchent
// (fonctions pures : testées sans base).
import { addDays, daysBetween } from './dates';

/** Trajet d'un camion : premier et dernier jour (dates à minuit UTC) et nombre de jours comptés dans son coût. */
export interface TruckTrip {
  reference: string;
  from: Date;
  to: Date;
  days: number;
}

export interface ExcessDays {
  from: Date;
  to: Date;
  /** Jours comptés en trop entre ces deux dates. */
  days: number;
  trips: TruckTrip[];
}

/** Missions d'un même chargement groupé : un seul trajet, du premier départ à la dernière livraison, avec le plus grand nombre de jours. */
export const mergeTrips = (a: TruckTrip, b: TruckTrip): TruckTrip => ({
  reference: a.reference, from: a.from < b.from ? a.from : b.from, to: a.to > b.to ? a.to : b.to, days: Math.max(a.days, b.days),
});

/** Une journée de conducteur dure au plus 15 h (24 h moins 9 h de repos) : une nuit de travail reste UNE journée, même après minuit. */
const SHIFT_HOURS = 15;
export const shiftsBetween = (from: Date, to: Date) => Math.max(1, Math.ceil(((to.getTime() - from.getTime()) / 3_600_000 - SHIFT_HOURS) / 24) + 1);

/**
 * Jours comptés en trop pour un camion. Chaque trajet demande ses jours entre son départ et sa livraison (au-delà si le bureau en a prévu
 * davantage, retour compris) ; chaque journée du calendrier est donnée au trajet qui finit le plus tôt. Un trajet qui n'a pas toutes ses
 * journées en compte donc au moins une déjà comptée ailleurs : il est signalé avec ceux qui occupent les mêmes jours.
 */
export function excessDays(all: TruckTrip[]): ExcessDays[] {
  const trips = all
    .filter((t) => t.days > 0)
    .map((trip) => ({ trip, left: trip.days, end: new Date(Math.max(trip.to.getTime(), addDays(trip.from, trip.days - 1).getTime())) }))
    .sort((a, b) => a.trip.from.getTime() - b.trip.from.getTime() || a.end.getTime() - b.end.getTime());
  const given = new Map<number, (typeof trips)[number]>(); // journée -> trajet qui la compte
  const found: ExcessDays[] = [];
  let open: typeof trips = [];
  let next = 0;
  for (let day = trips[0]?.trip.from; day && (next < trips.length || open.length); day = open.length ? addDays(day, 1) : trips[next]?.trip.from) {
    while (next < trips.length && trips[next].trip.from <= day) open.push(trips[next++]);
    open.sort((a, b) => a.end.getTime() - b.end.getTime());
    given.set(day.getTime(), open[0]);
    open[0].left--;
    for (const late of open.filter((t) => t.left > 0 && t.end <= day)) {
      // Les jours d'avant, sans interruption, pris par des trajets qui finissent au plus tard ce jour-là : ce sont eux qui se marchent dessus
      const busy = new Set([late]);
      let from = day;
      for (let d = day, taken = given.get(d.getTime()); taken && taken.end <= late.end; d = addDays(d, -1), taken = given.get(d.getTime())) {
        busy.add(taken);
        from = d;
      }
      const cluster = { from, to: day, days: late.left, trips: [...busy].map((t) => t.trip) };
      const last = found.at(-1);
      if (last && last.to >= cluster.from) {
        Object.assign(last, {
          from: new Date(Math.min(last.from.getTime(), from.getTime())), to: day, days: last.days + cluster.days,
          trips: [...new Set([...last.trips, ...cluster.trips])],
        });
      } else found.push(cluster);
    }
    open = open.filter((t) => t.left > 0 && t.end > day);
  }
  for (const f of found) f.trips.sort((a, b) => a.from.getTime() - b.from.getTime() || a.reference.localeCompare(b.reference));
  return found;
}

/** Jours qu'un nouveau trajet peut compter entre `from` et `to` sans en reprendre un déjà compté par les autres. */
export function freeDays(others: TruckTrip[], from: Date, to: Date): number {
  const total = (trips: TruckTrip[]) => excessDays(trips).reduce((sum, e) => sum + e.days, 0);
  const before = total(others);
  for (let days = daysBetween(from, to) + 1; days > 0; days--) if (total([...others, { reference: '', from, to, days }]) === before) return days;
  return 0;
}
