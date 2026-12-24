import { Prisma } from '@prisma/client';

/** Fait passer une par une, jusqu'à la fin de la transaction, les demandes qui portent la même clé (aucune ligne à verrouiller encore). */
export async function lockKey(tx: Prisma.TransactionClient, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(2, hashtext(${key}))`; // 2 : espace à part de `lockAssignments`
}

/**
 * Verrouille des lignes jusqu'à la fin de la transaction, avant de vérifier puis d'écrire :
 * une demande simultanée attend son tour et relit l'état à jour.
 */
export async function lockRows(tx: Prisma.TransactionClient, table: 'Alert' | 'Appointment' | 'Breakdown' | 'Charge' | 'Driver' | 'DutySession' | 'Expense' | 'Invoice' | 'LoadGroup' | 'MaintenanceRequest' | 'Mission' | 'Quote' | 'Trailer' | 'Truck' | 'Warning' | 'Waybill', ids: string[]) {
  if (!ids.length) return;
  await tx.$queryRaw`SELECT "id" FROM ${Prisma.raw(`"${table}"`)} WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
}
