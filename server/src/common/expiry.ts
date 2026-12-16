import { daysBetween, today } from './dates';

export const DEFAULT_THRESHOLDS = [90, 60, 30, 7, 0];

export type DocumentStatus = 'VALID' | 'EXPIRING' | 'EXPIRED' | 'NO_EXPIRY';

/**
 * Statut d'un document. Il reste valable le jour de son échéance, et « bientôt expiré »
 * à partir du plus grand seuil d'alerte.
 */
export function expiryStatus(expiresAt: Date | null, thresholds = DEFAULT_THRESHOLDS, ref = today()) {
  if (!expiresAt) return { status: 'NO_EXPIRY' as DocumentStatus, daysLeft: null };
  const daysLeft = daysBetween(ref, expiresAt);
  const status: DocumentStatus =
    daysLeft < 0 ? 'EXPIRED' : daysLeft <= Math.max(0, ...thresholds) ? 'EXPIRING' : 'VALID';
  return { status, daysLeft };
}

/** Palier d'alerte atteint : le plus petit seuil supérieur ou égal aux jours restants. */
export function alertThreshold(daysLeft: number, thresholds = DEFAULT_THRESHOLDS): number | null {
  // Le jour J (0) alerte toujours, même s'il est absent des paramètres
  const reached = [...thresholds, 0].filter((threshold) => daysLeft <= threshold);
  return reached.length ? Math.min(...reached) : null;
}

/** Statut le plus préoccupant d'une liste de documents, ou null s'il n'y en a aucun. */
export function worstStatus(statuses: DocumentStatus[]): DocumentStatus | null {
  const order: DocumentStatus[] = ['EXPIRED', 'EXPIRING', 'VALID', 'NO_EXPIRY'];
  return order.find((status) => statuses.includes(status)) ?? null;
}
