import { BadRequestException, ConflictException } from '@nestjs/common';

/** Écart avec le dernier relevé au-delà duquel le conducteur doit confirmer sa saisie. */
export const UNUSUAL_GAP_KM = 5_000;

/**
 * Contrôle un relevé ; renvoie vrai s'il est inhabituel (et confirmé), donc à signaler au parc.
 * Un compteur à 0 veut dire « jamais relevé » : le premier relevé ne peut pas être inhabituel.
 */
export function checkMileage(last: number, entered: number, confirmed = false): boolean {
  if (entered < last) throw new BadRequestException(`Kilométrage inférieur au dernier relevé (${last} km)`);
  const unusual = last > 0 && entered - last > UNUSUAL_GAP_KM;
  if (unusual && !confirmed) {
    // Le code permet à l'application de demander confirmation au lieu d'afficher une erreur
    throw new ConflictException({
      statusCode: 409,
      code: 'MILEAGE_UNUSUAL',
      message: 'Kilométrage inhabituel : vérifiez la saisie',
      lastMileageKm: last,
    });
  }
  return unusual;
}
