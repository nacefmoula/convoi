import { VehicleStatus } from '@prisma/client';
import { today } from '../../common/dates';

/**
 * Date de retrait d'un camion : premier jour où il ne fait plus partie du parc. Elle suit le statut : posée quand il devient « Retiré »,
 * effacée s'il revient. Le résultat de gestion garde ainsi ses jours d'avant, et la part de structure des autres camions pour les mois passés.
 */
export const retirement = (before: VehicleStatus | null, after: VehicleStatus | undefined, on = today()) =>
  after === undefined || after === before ? {} : { retiredOn: after === 'RETIRED' ? on : null };
