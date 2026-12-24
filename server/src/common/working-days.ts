import { addDays } from './dates';

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Dimanche de Pâques (calcul grégorien de Meeus), à minuit UTC. */
function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - (c % 4)) % 7;
  const f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
  return new Date(Date.UTC(year, Math.floor(f / 31) - 1, (f % 31) + 1));
}

/** Les 11 jours fériés de France métropolitaine (hors Alsace-Moselle). */
export function publicHolidays(year: number): string[] {
  const sunday = easter(year);
  const fixed = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map((day) => `${year}-${day}`);
  return [...fixed, ...[1, 39, 50].map((days) => iso(addDays(sunday, days)))].sort((a, b) => a.localeCompare(b));
}

/** Samedis, dimanches et jours fériés de la période, bornes incluses. */
export function daysOff(from: Date, to: Date): string[] {
  const holidays = new Set<string>();
  for (let year = from.getUTCFullYear(); year <= to.getUTCFullYear(); year++) publicHolidays(year).forEach((day) => holidays.add(day));
  const off: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    if ([0, 6].includes(day.getUTCDay()) || holidays.has(iso(day))) off.push(iso(day));
  }
  return off;
}

/** Jours ouvrés (lundi au vendredi, hors fériés), bornes incluses. */
export function workingDays(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1 - daysOff(from, to).length;
}
