import { addDays, daysBetween } from './dates';
import { addMonths } from './lease';

export const REMINDER_LEVELS = [1, 2, 3, 4] as const;
export type ReminderLevelNumber = (typeof REMINDER_LEVELS)[number];
/** Dernier niveau : un projet de mise en demeure en PDF, que le logiciel n'envoie jamais. */
export const FORMAL_NOTICE = 4;

/** Indemnité forfaitaire pour frais de recouvrement, par facture (Code de commerce, D441-5). */
export const RECOVERY_FEE_CENTS = 4000;

export interface ReminderLevel {
  level: number;
  /** Jours de retard à partir desquels ce niveau s'ouvre. */
  days: number;
  name: string;
  subject: string;
  body: string;
}

/**
 * Pénalités de retard, à titre indicatif : reste dû TTC × taux annuel × jours de retard / 365, au centime le plus proche.
 * `ratePercent` a deux décimales au plus : le calcul se fait en entiers.
 */
export function latePenaltyCents(dueCents: number, ratePercent: number, daysLate: number): number {
  if (dueCents <= 0 || daysLate <= 0) return 0;
  const numerator = BigInt(dueCents) * BigInt(Math.round(ratePercent * 100)) * BigInt(daysLate);
  const denominator = 10_000n * 365n;
  return Number((2n * numerator + denominator) / (2n * denominator));
}

export interface SentReminder {
  level: number;
  status: 'SENDING' | 'SENT' | 'FAILED' | 'PREPARED';
  sentAt: Date | null;
  createdAt: Date;
}

/**
 * Prochaine relance proposée. Les niveaux se suivent, sans en sauter ; l'écart prévu entre deux niveaux est respecté
 * même quand la première part en retard (sinon une vieille facture recevrait trois messages le même jour).
 * `on` = premier jour où elle peut partir. Null : tous les niveaux sont faits.
 */
export function nextReminder(dueDate: Date, levels: ReminderLevel[], done: SentReminder[], dayOf: (instant: Date) => Date): { level: number; on: Date } | null {
  const past = done.filter((r) => r.status !== 'FAILED').sort((a, b) => a.level - b.level);
  const last = past.at(-1);
  const next = levels.find((l) => l.level > (last?.level ?? 0));
  if (!next) return null;
  const opens = addDays(dueDate, next.days);
  const previous = last && levels.find((l) => l.level === last.level);
  if (!last || !previous) return { level: next.level, on: opens };
  const spaced = addDays(dayOf(last.sentAt ?? last.createdAt), next.days - previous.days);
  return { level: next.level, on: spaced > opens ? spaced : opens };
}

/** Prescription d'un an à compter de la livraison (transport de marchandises, Code de commerce, L133-6). */
export const LIMITATION_MONTHS = 12;
const LIMITATION_ALERTS = [12, 11, 9];

/** Dernier palier atteint (9, 11 ou 12 mois), ou null. */
export const limitationStep = (from: Date, day: Date): number | null => LIMITATION_ALERTS.find((months) => day >= addMonths(from, months)) ?? null;
export const limitationDate = (from: Date): Date => addMonths(from, LIMITATION_MONTHS);

export const daysLate = (dueDate: Date | null, day: Date) => (dueDate ? Math.max(0, daysBetween(dueDate, day)) : 0);
