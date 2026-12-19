import { daysBetween, today } from './dates';

export const DEFAULT_THRESHOLDS = [90, 60, 30, 7, 0];

/**
 * Seuils d'alerte : ceux par défaut, et ceux propres à un type de document quand l'administrateur en a réglé
 * (Paramètres › Documents). Un type sans réglage propre garde les seuils par défaut.
 */
export class DocumentThresholds {
  constructor(
    readonly fallback: number[] = DEFAULT_THRESHOLDS,
    readonly byType: Partial<Record<string, number[]>> = {},
  ) {}

  of(type?: string): number[] {
    return (type && this.byType[type]) || this.fallback;
  }
}

/** Une liste de seuils, ou des seuils par type. */
export type Thresholds = number[] | DocumentThresholds;

const thresholdsOf = (thresholds: Thresholds, type?: string) => (Array.isArray(thresholds) ? thresholds : thresholds.of(type));

export type DocumentStatus = 'VALID' | 'EXPIRING' | 'EXPIRED' | 'NO_EXPIRY';

/**
 * Statut d'un document. Il reste valable le jour de son échéance, et « bientôt expiré »
 * à partir du plus grand seuil d'alerte.
 */
export function expiryStatus(expiresAt: Date | null, thresholds: Thresholds = DEFAULT_THRESHOLDS, ref = today(), type?: string) {
  if (!expiresAt) return { status: 'NO_EXPIRY' as DocumentStatus, daysLeft: null };
  const daysLeft = daysBetween(ref, expiresAt);
  const status: DocumentStatus =
    daysLeft < 0 ? 'EXPIRED' : daysLeft <= Math.max(0, ...thresholdsOf(thresholds, type)) ? 'EXPIRING' : 'VALID';
  return { status, daysLeft };
}

/** Palier d'alerte atteint : le plus petit seuil supérieur ou égal aux jours restants. */
export function alertThreshold(daysLeft: number, thresholds: Thresholds = DEFAULT_THRESHOLDS, type?: string): number | null {
  // Le jour J (0) alerte toujours, même s'il est absent des paramètres
  const reached = [...thresholdsOf(thresholds, type), 0].filter((threshold) => daysLeft <= threshold);
  return reached.length ? Math.min(...reached) : null;
}

/** Statut le plus préoccupant d'une liste de documents, ou null s'il n'y en a aucun. */
export function worstStatus(statuses: DocumentStatus[]): DocumentStatus | null {
  const order: DocumentStatus[] = ['EXPIRED', 'EXPIRING', 'VALID', 'NO_EXPIRY'];
  return order.find((status) => statuses.includes(status)) ?? null;
}
