import { Role, VehicleDocumentType } from '@prisma/client';
import { daysBetween, addDays } from './dates';

/** Documents du contrat de location : ils suivent les droits de l'écran LLD / LOA, pas ceux des autres documents du véhicule. */
const LEASE_DOCUMENTS: VehicleDocumentType[] = ['CONTRAT_LOCATION', 'ECHEANCIER_LOCATION', 'AVENANT_LOCATION'];
export const isLeaseDocument = (type: VehicleDocumentType) => LEASE_DOCUMENTS.includes(type);
export const canReadLeaseDocuments = (role: Role) => role === 'PARC' || role === 'COMPTA' || role === 'SUPER_ADMIN';

/** Paliers d'alerte de fin de contrat (jours restants). Le jour de l'échéance et au-delà alerte aussi. */
export const LEASE_THRESHOLDS = [90, 30];

/** Ajoute des mois à une date sans heure (stockée à minuit UTC), en gardant le même quantième quand le mois le permet. */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return result;
}

/** Mois entiers écoulés entre deux dates (jamais négatif). */
export function wholeMonths(from: Date, to: Date): number {
  const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth()) - (to.getUTCDate() < from.getUTCDate() ? 1 : 0);
  return Math.max(0, months);
}

interface LeaseDates {
  rentStartDate: Date | null;
  rentMonths: number | null;
  rentEndDate: Date | null;
}

/**
 * Dernier jour du contrat : début + durée - 1 jour quand les deux sont connus (un contrat de 12 mois qui commence le 1er janvier
 * finit le 31 décembre), sinon la fin saisie.
 */
export function leaseEnd({ rentStartDate, rentMonths, rentEndDate }: LeaseDates): Date | null {
  if (rentStartDate && rentMonths) return addDays(addMonths(rentStartDate, rentMonths), -1);
  return rentEndDate;
}

/** Jours restants avant la fin du contrat (négatif : terminé), ou null sans date de fin. */
export const leaseDaysLeft = (dates: LeaseDates, now: Date) => {
  const end = leaseEnd(dates);
  return end ? daysBetween(now, end) : null;
};
