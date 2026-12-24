// Les échéances sont des dates sans heure, stockées à minuit UTC.
const PARIS_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }); // AAAA-MM-JJ

/** Date du jour en France. */
export function today(now = new Date()): Date {
  return new Date(`${PARIS_DAY.format(now)}T00:00:00Z`);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export function daysBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

/** « 24/12/2026 à 09:30 », heure de Paris. */
export const formatInstant = (date: Date) => date.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' }).replace(' ', ' à ');

export const formatDay = (date: Date) => date.toLocaleDateString('fr-FR', { timeZone: 'UTC' });

/** 'AAAA-MM-JJ' vers Date. `undefined` = ne pas modifier, `null` = effacer. */
export function toDate(value: string | null | undefined): Date | null | undefined {
  return value ? new Date(`${value}T00:00:00Z`) : (value as null | undefined);
}

const PARIS_HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' });

/** Instant réel du début d'une journée en France (`day` = date à minuit UTC). */
export function parisMidnight(day: Date): Date {
  return new Date(day.getTime() - Number(PARIS_HOUR.format(day)) * 3_600_000);
}

/** Jour français d'un instant, au format AAAA-MM-JJ. */
export const parisDay = (instant: Date) => PARIS_DAY.format(instant);
