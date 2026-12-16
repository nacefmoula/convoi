import type { Role } from './types';

// Charte : vert = valide, or = attention ou échéance proche, rouge = urgence, expiré ou réserve,
// bleu = prévu ou en cours, gris = brouillon ou terminé
export const BLUE = '#123CA3';
export const RED = '#E51B24';
export const GOLD = '#C99724';
export const BLACK = '#111111';
export const GREEN = '#2E8B57';
const GREY = 'default';

export type Labels = Record<string, { text: string; color: string }>;

export const ROLES: Record<Role, string> = {
  SUPER_ADMIN: 'Administrateur',
  EXPLOITATION: 'Exploitation',
  RH: 'Ressources humaines',
  PARC: 'Parc',
  COMPTA: 'Comptabilité',
  CONDUCTEUR: 'Conducteur',
};

export const DRIVER_STATUS: Labels = {
  ACTIVE: { text: 'Actif', color: GREEN },
  SUSPENDED: { text: 'Suspendu', color: GOLD },
  LEFT: { text: 'Sorti', color: GREY },
};
export const DRIVER_DOCUMENTS: Record<string, string> = {
  PERMIS_CE: 'Permis C+E',
  CARTE_CONDUCTEUR: 'Carte conducteur',
  FIMO_CQC: 'FIMO / CQC',
  FCO: 'FCO',
  VISITE_MEDICALE: 'Visite médicale',
  AUTRE: 'Autre',
};
export const VEHICLE_DOCUMENTS: Record<string, string> = {
  CARTE_GRISE: 'Carte grise',
  ASSURANCE: 'Assurance',
  CONTROLE_TECHNIQUE: 'Contrôle technique',
  TACHYGRAPHE: 'Tachygraphe',
  AUTRE: 'Autre',
};
export const VEHICLE_STATUS: Labels = {
  AVAILABLE: { text: 'Disponible', color: GREEN },
  IN_MAINTENANCE: { text: 'En maintenance', color: GOLD },
  IMMOBILIZED: { text: 'Immobilisé', color: RED },
  RETIRED: { text: 'Retiré', color: GREY },
};
export const ASSIGNMENT_STATUS: Labels = {
  PLANNED: { text: 'Prévue', color: BLUE },
  ACTIVE: { text: 'En cours', color: BLUE },
  ENDED: { text: 'Terminée', color: GREY },
  CANCELLED: { text: 'Annulée', color: GREY },
};
export const MISSION_STATUS: Labels = {
  DRAFT: { text: 'À affecter', color: GOLD },
  PLANNED: { text: 'Prévue', color: BLUE },
  IN_PROGRESS: { text: 'En cours', color: BLUE },
  DELIVERED: { text: 'Livrée', color: GREEN },
  CANCELLED: { text: 'Annulée', color: GREY },
};
export const INSPECTION_TYPE: Record<string, string> = { DEPARTURE: 'Départ', RETURN: 'Retour' };
export const PHOTO_POSITION: Record<string, string> = {
  FRONT: 'Avant',
  REAR: 'Arrière',
  LEFT: 'Côté gauche',
  RIGHT: 'Côté droit',
  DAMAGE: 'Dégât',
  OTHER: 'Autre',
};
export const WAYBILL_STATUS: Labels = {
  TO_ASSIGN: { text: 'À affecter', color: GOLD },
  ASSIGNED: { text: 'Affectée', color: GREEN },
};
export const QUOTE_STATUS: Labels = {
  DRAFT: { text: 'Brouillon', color: GREY },
  SENT: { text: 'Envoyé', color: BLUE },
  ACCEPTED: { text: 'Accepté', color: GREEN },
  REFUSED: { text: 'Refusé', color: RED },
  CONVERTED: { text: 'Converti', color: GREEN },
};
export const INVOICE_STATUS: Labels = {
  DRAFT: { text: 'Brouillon', color: GREY },
  ISSUED: { text: 'Émise', color: BLUE },
};
export const INVOICE_TYPE: Record<string, string> = { INVOICE: 'Facture', CREDIT_NOTE: 'Avoir' };
export const PAYMENT_STATUS: Labels = {
  UNPAID: { text: 'À payer', color: GOLD },
  PARTIAL: { text: 'Partiel', color: GOLD },
  PAID: { text: 'Payée', color: GREEN },
};
export const ALERT_TYPE: Record<string, string> = {
  SOS: 'SOS',
  DRIVER_DOCUMENT: 'Document conducteur',
  VEHICLE_DOCUMENT: 'Document véhicule',
  GPS_LOST: 'GPS coupé',
  BREAKDOWN: 'Panne',
  MAINTENANCE_REQUEST: 'Maintenance',
};

/** Options d'une liste déroulante à partir d'un dictionnaire de libellés. */
export const options = (labels: Labels | Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label: typeof label === 'string' ? label : label.text }));
