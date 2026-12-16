import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Sécurité : un véhicule ne redevient pas disponible tant qu'une panne qui l'immobilise n'est pas close. */
export async function requireNoImmobilizingBreakdown(
  tx: Prisma.TransactionClient,
  vehicle: { truckId?: string | null; trailerId?: string | null },
  exceptId?: string,
) {
  const open = await tx.breakdown.count({
    where: { ...vehicle, immobilized: true, status: { not: 'CLOSED' }, id: exceptId ? { not: exceptId } : undefined },
  });
  if (open) throw new ConflictException('Une panne qui immobilise ce véhicule est encore ouverte : clôturez-la d’abord');
}
