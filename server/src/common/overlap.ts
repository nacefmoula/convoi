import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * À appeler en tête de toute transaction qui vérifie puis écrit une affectation : elles passent
 * une par une. Sans cela, une demande simultanée s'intercale entre le contrôle et l'écriture, et
 * la contrainte d'exclusion peut provoquer un interblocage dans PostgreSQL.
 */
export async function lockAssignments(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(1)`; // libéré à la fin de la transaction
}

/** Dernier rempart : un chevauchement refusé par la base devient un message clair. */
export function overlapToConflict(error: unknown): never {
  if (error instanceof Error && /Assignment_(truck|trailer)_no_overlap|23P01/.test(error.message)) {
    throw new ConflictException('Camion ou remorque déjà affecté sur cette période');
  }
  throw error;
}
