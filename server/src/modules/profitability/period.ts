// Période du résultat de gestion : un jour, une semaine (lundi au dimanche), un mois ou une année, en dates de Paris.
import { addDays } from '../../common/dates';

export type PeriodKind = 'day' | 'week' | 'month' | 'year';

export interface Period {
  kind: PeriodKind;
  /** Premier et dernier jour, à minuit UTC, bornes incluses. */
  from: Date;
  to: Date;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Période qui contient `day` (date à minuit UTC). */
export function periodOf(kind: PeriodKind, day: Date): Period {
  const y = day.getUTCFullYear();
  const m = day.getUTCMonth();
  switch (kind) {
    case 'day':
      return { kind, from: day, to: day };
    case 'week': {
      const sinceMonday = (day.getUTCDay() + 6) % 7;
      const from = addDays(day, -sinceMonday);
      return { kind, from, to: addDays(from, 6) };
    }
    case 'month':
      return { kind, from: new Date(Date.UTC(y, m, 1)), to: new Date(Date.UTC(y, m + 1, 0)) };
    case 'year':
      return { kind, from: new Date(Date.UTC(y, 0, 1)), to: new Date(Date.UTC(y, 11, 31)) };
  }
}

/** Libellé à l'écran : « 18/12/2026 », « Semaine du 14/12 au 20/12/2026 », « Décembre 2026 », « 2026 ». */
export function periodLabel({ kind, from, to }: Period): string {
  const fr = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString('fr-FR', { timeZone: 'UTC', ...options });
  if (kind === 'day') return fr(from, { day: '2-digit', month: '2-digit', year: 'numeric' });
  if (kind === 'week') return `Semaine du ${fr(from, { day: '2-digit', month: '2-digit' })} au ${fr(to, { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
  if (kind === 'month') return fr(from, { month: 'long', year: 'numeric' }).replace(/^./, (c) => c.toUpperCase());
  return iso(from).slice(0, 4);
}
