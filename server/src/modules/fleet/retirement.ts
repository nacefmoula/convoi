import { ConflictException } from '@nestjs/common';
import { Prisma, VehicleStatus } from '@prisma/client';
import { today } from '../../common/dates';

/**
 * Date de retrait d'un camion : premier jour où il ne fait plus partie du parc. Elle suit le statut : posée quand il devient « Retiré »,
 * effacée s'il revient. Le résultat de gestion garde ainsi ses jours d'avant, et la part de structure des autres camions pour les mois passés.
 */
export const retirement = (before: VehicleStatus | null, after: VehicleStatus | undefined, on = today()) =>
  after === undefined || after === before ? {} : { retiredOn: after === 'RETIRED' ? on : null };

/** Un véhicule affecté à un conducteur (ou encore en service) ne se retire pas : le conducteur l'apprendrait en démarrant. */
export async function assertNotAssigned(tx: Prisma.TransactionClient, vehicle: { truckId: string } | { trailerId: string }, hint = '') {
  const assigned = await tx.assignment.count({
    where: { ...vehicle, OR: [{ status: { in: ['PLANNED', 'ACTIVE'] }, endAt: { gte: new Date() } }, { dutySessions: { some: { status: { not: 'ENDED' } } } }] },
  });
  if (assigned) throw new ConflictException(`Ce véhicule est affecté à un conducteur : terminez d’abord son affectation${hint}`);
}
