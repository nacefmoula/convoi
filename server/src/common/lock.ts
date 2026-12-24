import { Prisma } from '@prisma/client';

/**
 * Verrouille des lignes jusqu'à la fin de la transaction, avant de vérifier puis d'écrire :
 * une demande simultanée attend son tour et relit l'état à jour.
 */
export async function lockRows(tx: Prisma.TransactionClient, table: 'Alert' | 'Breakdown' | 'Charge' | 'Driver' | 'DutySession' | 'Expense' | 'Invoice' | 'LoadGroup' | 'MaintenanceRequest' | 'Mission' | 'Quote' | 'Trailer' | 'Truck' | 'Waybill', ids: string[]) {
  if (!ids.length) return;
  await tx.$queryRaw`SELECT "id" FROM ${Prisma.raw(`"${table}"`)} WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
}
