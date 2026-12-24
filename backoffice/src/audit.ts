/**
 * Journal d'audit en clair. Les lignes enregistrées portent les noms et les codes de l'API (« isActive : false ») : l'administrateur lit des
 * mots, des dates et des montants. Rien n'est caché : un champ sans nom connu garde celui de l'API.
 */
import { fieldLabel, readable } from './errors.ts';

/** Champs qui ne figurent dans aucun formulaire ; les autres reprennent leur nom de formulaire (`errors.ts`). */
const LABELS: Record<string, string> = {
  id: 'Identifiant', requestId: 'Numéro d’envoi', createdAt: 'Créé le', updatedAt: 'Modifié le', createdById: 'Créé par', title: 'Titre', active: 'Actif', isActive: 'Actif', archivedAt: 'Archivé le',
  toVerify: 'À vérifier', fileId: 'Fichier', photoId: 'Photo', messageId: 'Message', userId: 'Utilisateur', key: 'Paramètre', value: 'Valeur', lignes: 'Nombre de lignes', position: 'Position',
  // Alertes et suivi
  closedAt: 'Clôturé le', handledById: 'Suivi par', resolutionNote: 'Ce qui a été fait', deadline: 'Échéance', thresholdDays: 'Palier (jours)', sosNature: 'Nature du SOS',
  breakdownId: 'Panne', maintenanceRequestId: 'Demande de maintenance', invoiceId: 'Facture', equipmentId: 'Matériel', costSheetId: 'Fiche coûts',
  driverDocumentId: 'Document du conducteur', vehicleDocumentId: 'Document du véhicule', latitude: 'Latitude', longitude: 'Longitude',
  // Missions, affectations, états des lieux
  startAt: 'Début', endAt: 'Fin', byOffice: 'Fixée par le bureau', forced: 'Forcée', forceReason: 'Motif du forçage', assignmentId: 'Affectation', loadGroupId: 'Chargement groupé',
  enRouteAt: 'En route le', arrivedAt: 'Arrivé au chargement le', loadedAt: 'Chargé le', startedAt: 'Démarré le', deliveredAt: 'Livré le', endedAt: 'Terminé le',
  plannedKmSource: 'Origine des km prévus', costCalculationId: 'Calcul de trajet', actualsFrozenAt: 'Réel relevé le', gpsPartialKm: 'Km vus par un relevé GPS incomplet',
  waybillId: 'Lettre de voiture', hasReserve: 'Avec réserve', scannedAt: 'Envoyée le', clientHint: 'Client indiqué par le conducteur', hasDamage: 'Dégât signalé', signedAt: 'Signé le', immobilized: 'Véhicule immobilisé',
  firstRegisteredAt: 'Mise en circulation', nextMaintenanceAt: 'Prochain entretien', mileage: 'Kilométrage',
  discardedAt: 'Écartée le', discardedById: 'Écartée par', discardReason: 'Motif de la mise à l’écart', distinctAt: 'Comparée le', comparees: 'Lettres comparées', doublon: 'Doublon', retiredOn: 'Hors du parc depuis le',
  // Données personnelles : ce que l'effacement de la nuit a retiré
  anonymizedAt: 'Anonymisé le', journal: 'Lignes du journal effacées', connexions: 'Connexions effacées', adressesIp: 'Adresses IP effacées', positionsSos: 'Positions de SOS effacées', positionsGpsCoupe: 'Positions « GPS coupé » effacées',
  auditMonths: 'Journal d’audit (mois)', connectionMonths: 'Connexions et adresses IP (mois)', sosPositionMonths: 'Position d’un SOS (mois)', departedDriverMonths: 'Conducteur parti (mois)',
  // Devis, factures, règlements, frais
  issueDate: 'Date d’émission', totalHt: 'Total HT', totalVat: 'Total TVA', totalTtc: 'Total TTC', paidAmount: 'Déjà réglé', paidAt: 'Réglée le', paymentStatus: 'Paiement', creditedTtc: 'Avoirs TTC',
  creditReason: 'Motif de l’avoir', creditedInvoiceId: 'Facture d’origine', clientSnapshot: 'Client à l’émission', disputedAt: 'Litige depuis le', disputeReason: 'Motif du litige', quoteId: 'Devis', pdfId: 'PDF',
  level: 'Niveau', toEmail: 'Destinataire', sentAt: 'Envoyé le', confirmed: 'Réception par le service d’envoi confirmée', automatic: 'Automatique', amountDueCents: 'Reste dû', penaltyCents: 'Pénalités', feeCents: 'Indemnité', daysLate: 'Jours de retard',
  cancelledAt: 'Annulé le', cancelledById: 'Annulé par', cancelReason: 'Motif de l’annulation', receiptId: 'Justificatif', reimbursedAt: 'Remboursée le', rejectionReason: 'Motif du refus',
  includedInEstimate: 'Déjà dans le prix de revient estimé', vatRates: 'TVA par taux', uncertainAt: 'Réponse perdue le', settingsYear: 'Année des paramètres', totalCostCents: 'Prix de revient', marginCents: 'Marge', fuelPriceDay: 'Jour du prix du gazole', fuelPriceNetMc: 'Gazole net', fuelPriceTtcMc: 'Gazole TTC', fuelPriceSource: 'Origine du prix du gazole',
  // Personnel
  decidedAt: 'Décidé le', decidedById: 'Décidé par', decisionNote: 'Motif de la décision', workRelated: 'Lié au travail', effectiveOn: 'Date d’effet',
  leaveBalance: 'Solde de congés', leaveOpeningDays: 'Solde initial', leaveOpeningOn: 'Date du solde initial', leaveOpeningUnit: 'Unité du solde initial',
  recipients: 'Destinataires', senderId: 'Expéditeur', confidential: 'Confidentiel', doneAt: 'Effectué le', closeNote: 'Compte rendu', acknowledgedAt: 'Lu et compris le', postponedFromId: 'Reporté depuis', documentId: 'Document',
  month: 'Mois', globalScore: 'Note globale', ratedById: 'Noté par', coefficient: 'Coefficient', criterion: 'Critère', recalculated: 'Recalculée',
  revokedAt: 'Révoqué le', lastSeenAt: 'Dernière activité', platform: 'Système', activationExpiresAt: 'Code d’activation valable jusqu’au', leaseOutcome: 'Issue du contrat', leaseEndedOn: 'Contrat terminé le', leaseEndNote: 'Remarque de fin de contrat',
};

/** « isActive » -> « Actif », « truckId » -> « Camion ». */
export const auditField = (key: string): string => LABELS[key] ?? fieldLabel(key) ?? key;

const pad = (n: number) => String(n).padStart(2, '0');
/** Jour seul (minuit UTC dans l'API) ou instant, à l'heure du poste. */
function readDate(text: string): string {
  const [year, month, dayOfMonth] = text.slice(0, 10).split('-');
  const date = `${dayOfMonth}/${month}/${year}`;
  if (text.length === 10 || text.endsWith('T00:00:00.000Z')) return date;
  const at = new Date(text);
  return `${pad(at.getDate())}/${pad(at.getMonth() + 1)}/${at.getFullYear()} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** Valeur enregistrée, en clair ; `words` : les libellés de l'objet (statut, type) pour ce champ. */
export function auditValue(key: string, value: unknown, words: (key: string, code: string) => string | undefined = () => undefined): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non';
  if (typeof value === 'number') return /year$/i.test(key) ? String(value) : readable(key, value); // 2026, pas « 2 026 »
  if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/.test(value) ? readDate(value) : words(key, value) ?? value;
  if (Array.isArray(value)) return value.map((item) => auditValue(key, item, words)).filter(Boolean).join('\n');
  return Object.entries(value).flatMap(([name, inner]) => {
    const text = auditValue(name, inner, words);
    return text ? [`${auditField(name)} : ${text}`] : [];
  }).join(' ; ');
}
