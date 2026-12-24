// Missions qui se touchent (même jour, ou l'une repart le jour où l'autre arrive) : une journée de camion ou de conducteur comptée
// plusieurs fois se voit. Les deux se contrôlent à part : un camion peut avoir deux conducteurs, un conducteur changer de camion.
import { formatDay } from '../../common/dates';
import { ExcessDays, TripPart, TruckTrip, excessDays, tripOf } from '../../common/truck-calendar';

/** Une mission chiffrée, avec toutes celles de son chargement groupé. */
export interface DoneTrip {
  /** Référence de la mission, ou celle de son chargement groupé. */
  reference: string;
  truckId: string;
  driverId: string;
  parts: TripPart[];
  /** Jours comptés dans le coût, pour le camion et pour le conducteur. */
  truckDays: number;
  driverDays: number;
  /** Comptée dans la période affichée (et non dans une période précédente). */
  here: boolean;
}

type Calendars = Map<string, Map<string, TruckTrip>>; // camion ou conducteur -> référence -> trajet

const when = ({ from, to }: ExcessDays) => (from.getTime() === to.getTime() ? `le ${formatDay(to)}` : `du ${formatDay(from)} au ${formatDay(to)}`);
const references = ({ trips }: ExcessDays) => trips.map((t) => t.reference).join(', ');

export class DoubleDays {
  private readonly trucks: Calendars = new Map();
  private readonly drivers: Calendars = new Map();
  /** Trajet -> camions et conducteurs qui l'ont fait. */
  private readonly crew = new Map<string, { trucks: Set<string>; drivers: Set<string> }>();
  private readonly here: Set<string>;

  constructor(trips: DoneTrip[]) {
    this.here = new Set(trips.filter((t) => t.here).map((t) => t.reference));
    for (const { reference, truckId, driverId, parts, truckDays, driverDays } of trips) {
      const trip = tripOf(reference, parts);
      note(this.trucks, truckId, { ...trip, days: truckDays });
      note(this.drivers, driverId, { ...trip, days: driverDays });
      const crew = this.crew.get(reference) ?? { trucks: new Set(), drivers: new Set() };
      crew.trucks.add(truckId);
      crew.drivers.add(driverId);
      this.crew.set(reference, crew);
    }
  }

  truckWarnings(codeOf: (truckId: string) => string): string[] {
    return this.excess(this.trucks).map(({ id, ...e }) => {
      const relay = this.several(e, 'drivers');
      const unit = relay ? ' de camion' : '';
      const count = e.days > 1 ? `${e.days} jours${unit} comptés` : `1 jour${unit} compté`;
      const advice = relay
        ? 'Plusieurs conducteurs se sont relayés : corrigez les jours réels du camion (0 pour une journée déjà comptée) et gardez ceux de chacun dans « Jours du conducteur »'
        : 'Corrigez leurs jours réels (0 pour une journée déjà comptée), ou groupez-les si c’est le même trajet';
      return `${codeOf(id)}, ${when(e)} : ${count} en trop (${references(e)}). ${advice}`;
    });
  }

  /** Seulement s'il a changé de camion : sur un seul camion, l'avertissement du camion suffit. */
  private get driverExcess() {
    return this.excess(this.drivers).filter((e) => this.several(e, 'trucks'));
  }

  get driversToName(): string[] {
    return [...new Set(this.driverExcess.map((e) => e.id))];
  }

  driverWarnings(nameOf: (driverId: string) => string, codeOf: (truckId: string) => string): string[] {
    return this.driverExcess.map((e) => {
      const trips = e.trips.map((t) => `${t.reference} avec ${[...this.crew.get(t.reference)!.trucks].map(codeOf).join(' et ')}`).join(', ');
      const count = e.days > 1 ? `${e.days} jours de conducteur comptés` : '1 jour de conducteur compté';
      return `${nameOf(e.id)}, ${when(e)} : ${count} en trop, sur plusieurs camions (${trips}). Corrigez « Jours du conducteur » (0 pour une journée déjà comptée)`;
    });
  }

  /** Jours en trop, sauf ceux déjà signalés dans une période précédente. */
  private excess(calendars: Calendars) {
    return [...calendars].flatMap(([id, trips]) =>
      excessDays([...trips.values()]).filter((e) => e.trips.some((t) => this.here.has(t.reference))).map((e) => ({ id, ...e })));
  }

  private several({ trips }: ExcessDays, who: 'trucks' | 'drivers'): boolean {
    return new Set(trips.flatMap((t) => [...this.crew.get(t.reference)![who]])).size > 1;
  }
}

function note(calendars: Calendars, id: string, trip: TruckTrip) {
  const trips = calendars.get(id) ?? new Map<string, TruckTrip>();
  calendars.set(id, trips.set(trip.reference, trip));
}
