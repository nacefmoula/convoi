import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime.js';

dayjs.extend(relativeTime);

const euroFormat = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const numberFormat = new Intl.NumberFormat('fr-FR');

export const euros = (value: string | number) => euroFormat.format(Number(value));
export const tons = (kg: number) => `${numberFormat.format(kg / 1000)} t`;
/** « 4,80 m » : mètres de plancher. */
export const meters = (value: string | number) => `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value))} m`;
export const integer = (value: number) => numberFormat.format(value);
/** Jour sans heure (minuit UTC dans l'API) : ne dépend pas du fuseau du poste. */
/** Une date seule (échéance, émission) arrive à minuit pile en temps universel ; tout le reste est un instant, à ramener au jour d'ici. */
const isoDay = (value: string) => (value.length === 10 || value.endsWith('T00:00:00.000Z') ? value.slice(0, 10) : dayjs(value).format('YYYY-MM-DD'));
export const day = (value?: string | null) => (value ? dayjs(isoDay(value)).format('DD/MM/YYYY') : '-');
export const dateTime = (value?: string | null) => (value ? dayjs(value).format('DD/MM/YYYY HH:mm') : '-');
/** « il y a 12 s », « il y a 5 minutes ». */
export const fromNow = (value: string) => {
  const seconds = Math.max(0, dayjs().diff(value, 'second'));
  return seconds < 60 ? `il y a ${seconds} s` : dayjs(value).fromNow();
};
export const time = (value: string) => dayjs(value).format('HH:mm');
/** « 16/12 08:00 → 11:00 » ; le second jour n'est écrit que s'il change. */
export const period = (from: string, to: string) =>
  `${dayjs(from).format('DD/MM HH:mm')} → ${dayjs(to).format(dayjs(from).isSame(to, 'day') ? 'HH:mm' : 'DD/MM HH:mm')}`;
/** Valeur pour un champ date (AAAA-MM-JJ). */
export const toDay = (value?: string | null) => (value ? isoDay(value) : null);
export const todayIso = () => dayjs().format('YYYY-MM-DD');

export const fullName = (person: { firstName: string; lastName: string }) => `${person.lastName} ${person.firstName}`;
export const driverName = (driver?: { user: { firstName: string; lastName: string } } | null) =>
  driver ? fullName(driver.user) : '-';
/** « 2 missions », « 1 mission ». */
export const count = (n: number, word: string) => `${integer(n)} ${word.split(' ').map((w) => (n > 1 ? `${w}s` : w)).join(' ')}`;
/** « 7 jours », « 1 jour », « 2,5 jours ». */
export const days = (n: number) => `${numberFormat.format(n)} jour${Math.abs(n) >= 2 ? 's' : ''}`;
