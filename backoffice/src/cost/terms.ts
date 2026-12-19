// Vocabulaire du module « Prix de revient » : un seul libellé par grandeur, repris tel quel par tous les écrans.
//
//  - Coût kilométrique (CK)  : carburant + pneus + entretien, en €/km. Propre au véhicule (tracteur, ou tracteur + remorque).
//  - Coût complet au km      : CK + conducteur + véhicule (loyer, assurance...) + structure, ramenés au km, en €/km.
//  - Prix net du litre       : le gazole une fois la TVA récupérable, la remise et la TICPE remboursée déduites, en €/L.
//  - Prix de revient (€)     : un montant : un jour de travail, un trajet.
export const TERMS = {
  ck: 'Coût kilométrique (CK)',
  /** Ce que contient le CK : à afficher sous ou à côté du libellé. */
  ckContent: 'carburant + pneus + entretien',
  full: 'Coût complet au km',
  fullContent: 'coût kilométrique + conducteur + véhicule + structure, ramenés au km',
  litre: 'Prix net du litre',
  litreContent: 'gazole après TVA récupérable, remise et TICPE remboursée',
} as const;
