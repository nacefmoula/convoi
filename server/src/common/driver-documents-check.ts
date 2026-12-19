import { DriverDocumentType } from '@prisma/client';
import { DocumentStatus, Thresholds, expiryStatus } from './expiry';

/** Contrôle au démarrage du service. La FIMO et la FCO prouvent la même qualification. */
const REQUIRED: { code: string; label: string; types: DriverDocumentType[] }[] = [
  { code: 'PERMIS_CE', label: 'Permis C+E', types: ['PERMIS_CE'] },
  { code: 'CARTE_CONDUCTEUR', label: 'Carte conducteur', types: ['CARTE_CONDUCTEUR'] },
  { code: 'FIMO_FCO', label: 'FIMO / FCO', types: ['FIMO_CQC', 'FCO'] },
  { code: 'VISITE_MEDICALE', label: 'Visite médicale', types: ['VISITE_MEDICALE'] },
];

const BEST_FIRST: DocumentStatus[] = ['VALID', 'EXPIRING', 'NO_EXPIRY', 'EXPIRED'];

/**
 * Un document expiré ou manquant n'empêche de démarrer que si le blocage
 * est activé pour son type (paramètre « blockingDocuments »).
 */
export function checkDriverDocuments(
  documents: { type: DriverDocumentType; expiresAt: Date | null }[],
  blockingTypes: DriverDocumentType[],
  thresholds?: Thresholds,
  ref?: Date,
) {
  return REQUIRED.map(({ code, label, types }) => {
    const statuses = documents
      .filter((d) => types.includes(d.type))
      .map((d) => expiryStatus(d.expiresAt, thresholds, ref, d.type).status);
    const status = BEST_FIRST.find((s) => statuses.includes(s)) ?? ('MISSING' as const);
    const blocked = (status === 'EXPIRED' || status === 'MISSING') && types.some((t) => blockingTypes.includes(t));
    return { code, label, status, blocked };
  });
}
