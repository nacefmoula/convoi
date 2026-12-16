import { ConflictException } from '@nestjs/common';

/**
 * Deux demandes simultanées peuvent passer les contrôles : la base refuse alors la seconde
 * (contrainte d'exclusion). On traduit ce refus en message clair.
 */
export function overlapToConflict(error: unknown): never {
  if (error instanceof Error && /Assignment_(truck|trailer)_no_overlap|23P01/.test(error.message)) {
    throw new ConflictException('Camion ou remorque déjà affecté sur cette période');
  }
  throw error;
}
