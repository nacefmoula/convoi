import {
  ArrowLeftRight, Calendar, CalendarClock, Check, CircleCheck, Clock, Download, File, Inbox, LocateOff, LogIn, LogOut, Moon, Navigation, Pause, Pencil, Plus, Send, Trash2, TriangleAlert, Truck, Undo2, UserCheck, UserPlus, UserX, Wrench, X,
  type LucideIcon, Lock,
} from 'lucide-react';
import type { Tone } from './tokens';
import type { Role } from './types';

/** Statut : toujours une couleur, une icône et un libellé (DESIGN.md § 5). */
export type Labels = Record<string, { text: string; tone: Tone; icon: LucideIcon }>;

export const ROLES: Record<Role, string> = {
  SUPER_ADMIN: 'Administrateur',
  EXPLOITATION: 'Exploitation',
  RH: 'Ressources humaines',
  PARC: 'Parc',
  COMPTA: 'Comptabilité',
  CONDUCTEUR: 'Conducteur',
};

/** Compte du bureau : actif ou désactivé (le conducteur désactivé ne peut plus se connecter). */
export const USER_STATE: Labels = {
  ACTIVE: { text: 'Actif', tone: 'green', icon: CircleCheck },
  INACTIVE: { text: 'Désactivé', tone: 'neutral', icon: Pause },
};

export const DRIVER_STATUS: Labels = {
  ACTIVE: { text: 'Actif', tone: 'green', icon: CircleCheck },
  SUSPENDED: { text: 'Suspendu', tone: 'gold', icon: Pause },
  LEFT: { text: 'Sorti', tone: 'neutral', icon: LogOut },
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
  AVAILABLE: { text: 'Disponible', tone: 'green', icon: Check },
  IN_MAINTENANCE: { text: 'En maintenance', tone: 'gold', icon: Wrench },
  IMMOBILIZED: { text: 'Immobilisé', tone: 'red', icon: TriangleAlert },
  RETIRED: { text: 'Retiré', tone: 'neutral', icon: X },
};
export const ASSIGNMENT_STATUS: Labels = {
  PLANNED: { text: 'Prévue', tone: 'blueLight', icon: Calendar },
  ACTIVE: { text: 'En cours', tone: 'blue', icon: Truck },
  ENDED: { text: 'Terminée', tone: 'neutral', icon: Check },
  CANCELLED: { text: 'Annulée', tone: 'neutral', icon: X },
};
export const MISSION_STATUS: Labels = {
  DRAFT: { text: 'À affecter', tone: 'gold', icon: UserPlus },
  PLANNED: { text: 'Prévue', tone: 'blueLight', icon: Calendar },
  IN_PROGRESS: { text: 'En cours', tone: 'blue', icon: Navigation },
  DELIVERED: { text: 'Livrée', tone: 'green', icon: CircleCheck },
  CANCELLED: { text: 'Annulée', tone: 'neutral', icon: X },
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
/** État d'un conducteur sur la carte. */
export const DUTY_STATUS: Labels = {
  ACTIVE: { text: 'En service', tone: 'blue', icon: Truck },
  PAUSED: { text: 'Pause', tone: 'gold', icon: Pause },
  LOST: { text: 'GPS coupé', tone: 'red', icon: LocateOff },
  OFF: { text: 'Hors service', tone: 'neutral', icon: Moon },
};
export const WAYBILL_STATUS: Labels = {
  TO_ASSIGN: { text: 'À affecter', tone: 'gold', icon: Inbox },
  ASSIGNED: { text: 'Affectée', tone: 'green', icon: Check },
  DISCARDED: { text: 'Écartée', tone: 'neutral', icon: X },
};
export const QUOTE_STATUS: Labels = {
  DRAFT: { text: 'Brouillon', tone: 'neutral', icon: File },
  SENT: { text: 'Envoyé', tone: 'blue', icon: Send },
  ACCEPTED: { text: 'Accepté', tone: 'green', icon: Check },
  REFUSED: { text: 'Refusé', tone: 'neutral', icon: X },
  CONVERTED: { text: 'Converti', tone: 'green', icon: ArrowLeftRight },
};
export const INVOICE_STATUS: Labels = {
  DRAFT: { text: 'Brouillon', tone: 'neutral', icon: File },
  ISSUED: { text: 'Émise', tone: 'blue', icon: Send },
};
export const INVOICE_TYPE: Record<string, string> = { INVOICE: 'Facture', CREDIT_NOTE: 'Avoir' };
export const PAYMENT_STATUS: Labels = {
  UNPAID: { text: 'À payer', tone: 'gold', icon: Clock },
  PARTIAL: { text: 'Partiel', tone: 'gold', icon: Clock },
  PAID: { text: 'Payée', tone: 'green', icon: Check },
  CREDITED: { text: 'Annulée par avoir', tone: 'neutral', icon: Undo2 },
};
/** Relance d'une facture. « À vérifier » : le serveur s'est arrêté pendant l'envoi, on ne sait pas si le message est parti. */
export const REMINDER_STATUS: Labels = {
  SENT: { text: 'Envoyée', tone: 'green', icon: Check },
  SENDING: { text: 'À vérifier', tone: 'gold', icon: TriangleAlert },
  FAILED: { text: 'Non envoyée', tone: 'gold', icon: TriangleAlert },
  PREPARED: { text: 'Projet prêt', tone: 'blue', icon: File },
};
/** Document envoyé à Pennylane. */
export const PENNYLANE_STATUS: Labels = {
  PENDING: { text: 'En attente', tone: 'blue', icon: Clock },
  SENDING: { text: 'Envoi en cours', tone: 'blue', icon: Clock },
  SENT: { text: 'Envoyé', tone: 'green', icon: Check },
  ERROR: { text: 'Erreur', tone: 'gold', icon: TriangleAlert },
};
export const PENNYLANE_KIND: Record<string, string> = { INVOICE: 'Facture', CREDIT_NOTE: 'Avoir', CHARGE: 'Charge' };
/** Statut de paiement lu dans Pennylane (documentation officielle) ; un statut inconnu s'affiche « Lu dans Pennylane ». */
export const PENNYLANE_PAYMENT: Labels = {
  paid: { text: 'Payée', tone: 'green', icon: Check },
  partially_paid: { text: 'Partiel', tone: 'gold', icon: Clock },
  upcoming: { text: 'À venir', tone: 'neutral', icon: Clock },
  late: { text: 'En retard', tone: 'gold', icon: Clock },
  cancelled: { text: 'Annulée', tone: 'neutral', icon: X },
  missing: { text: 'Introuvable', tone: 'gold', icon: TriangleAlert },
};
export const ALERT_TYPE: Record<string, string> = {
  SOS: 'SOS',
  DRIVER_DOCUMENT: 'Document conducteur',
  VEHICLE_DOCUMENT: 'Document véhicule',
  GPS_LOST: 'GPS coupé',
  BREAKDOWN: 'Panne',
  MAINTENANCE_REQUEST: 'Maintenance',
  MILEAGE: 'Kilométrage inhabituel',
  LEASE_END: 'Fin de contrat LLD / LOA',
  EQUIPMENT_CONTROL: 'Contrôle de matériel',
  INVOICE_LIMITATION: 'Prescription de facture',
};

export const ALERT_STATUS: Labels = {
  OPEN: { text: 'À prendre en charge', tone: 'gold', icon: Clock },
  IN_PROGRESS: { text: 'Prise en charge', tone: 'blue', icon: UserCheck },
  CLOSED: { text: 'Clôturée', tone: 'neutral', icon: Check },
};

export const BREAKDOWN_CATEGORY: Record<string, string> = {
  FREINS: 'Freins',
  PNEU: 'Pneu',
  MOTEUR: 'Moteur',
  ECLAIRAGE: 'Éclairage',
  ATTELAGE: 'Attelage',
  CARROSSERIE: 'Carrosserie',
  AUTRE: 'Autre panne',
};
export const REPAIR_STATUS: Labels = {
  OPEN: { text: 'À traiter', tone: 'gold', icon: Clock },
  IN_PROGRESS: { text: 'En cours', tone: 'blue', icon: Wrench },
  CLOSED: { text: 'Clôturée', tone: 'neutral', icon: Check },
};
export const EXPENSE_CATEGORY: Record<string, string> = {
  PEAGE: 'Péage',
  CARBURANT: 'Carburant',
  REPAS: 'Repas',
  HEBERGEMENT: 'Hébergement',
  PARKING: 'Parking',
  AUTRE: 'Autre',
};
export const EXPENSE_STATUS: Labels = {
  PENDING: { text: 'En attente', tone: 'gold', icon: Clock },
  APPROVED: { text: 'Validée', tone: 'blue', icon: Check },
  REIMBURSED: { text: 'Remboursée', tone: 'green', icon: CircleCheck },
  REJECTED: { text: 'Refusée', tone: 'neutral', icon: X },
};
export const CHARGE_PAYMENT: Record<string, string> = {
  CARD: 'Carte',
  TRANSFER: 'Virement',
  DIRECT_DEBIT: 'Prélèvement',
  CHEQUE: 'Chèque',
  CASH: 'Espèces',
  OTHER: 'Autre',
};
export const LEAVE_TYPE: Record<string, string> = {
  CONGES_PAYES: 'Congés payés',
  RTT: 'RTT',
  SANS_SOLDE: 'Sans solde',
  MALADIE: 'Maladie',
  AUTRE: 'Autre',
};
export const LEAVE_UNIT: Record<string, string> = { OUVRABLES: 'ouvrables', OUVRES: 'ouvrés' };
export const LEAVE_STATUS: Labels = {
  PENDING: { text: 'En attente', tone: 'gold', icon: Clock },
  APPROVED: { text: 'Validé', tone: 'green', icon: Check },
  REJECTED: { text: 'Refusé', tone: 'neutral', icon: X },
  CANCELLED: { text: 'Annulé', tone: 'neutral', icon: X },
};

export const SOS_NATURE: Record<string, string> = {
  ACCIDENT: 'Accident',
  AGRESSION: 'Agression',
  PANNE: 'Panne',
  MALAISE: 'Malaise',
  AUTRE: 'Autre urgence',
};

/** Options d'une liste déroulante à partir d'un dictionnaire de libellés. */
export const options = (labels: Labels | Record<string, string>) =>
  Object.entries<Labels[string] | string>(labels).map(([value, label]) => ({ value, label: typeof label === 'string' ? label : label.text }));

/** Journal d'audit : type d'opération. La suppression est en rouge (DESIGN.md § 2), le reste reste discret. */
export const AUDIT_ACTION: Labels = {
  CREATE: { text: 'Création', tone: 'blue', icon: Plus },
  UPDATE: { text: 'Modification', tone: 'neutral', icon: Pencil },
  DELETE: { text: 'Suppression', tone: 'gold', icon: Trash2 },
  LOGIN: { text: 'Connexion', tone: 'neutral', icon: LogIn },
  LOGIN_BLOCKED: { text: 'Connexion bloquée', tone: 'gold', icon: Lock },
  ACTIVATE: { text: 'Activation', tone: 'green', icon: UserCheck },
  REVOKE: { text: 'Révocation', tone: 'gold', icon: X },
  SEND: { text: 'Envoi', tone: 'blueLight', icon: Send },
  EXPORT: { text: 'Export', tone: 'gold', icon: Download },
  ANONYMIZE: { text: 'Anonymisation', tone: 'gold', icon: UserX },
};
/** Journal d'audit : nom du modèle de l'API vers un libellé lisible (les autres s'affichent tels quels). */
export const AUDIT_ENTITY: Record<string, string> = {
  User: 'Utilisateur', Driver: 'Conducteur', DriverDocument: 'Document conducteur', DriverNote: 'Note RH', DriverCostSheet: 'Coût employeur',
  Truck: 'Camion', Trailer: 'Remorque', VehicleDocument: 'Document véhicule', VehicleCostSheet: 'Fiche coûts véhicule',
  Assignment: 'Affectation', Inspection: 'État des lieux', Breakdown: 'Panne', MaintenanceRequest: 'Demande de maintenance',
  Mission: 'Mission', LoadGroup: 'Chargement groupé', Waybill: 'Lettre de voiture', Client: 'Client', Contract: 'Contrat', Quote: 'Devis', Invoice: 'Facture', Payment: 'Règlement', InvoiceReminder: 'Relance de facture',
  Expense: 'Note de frais', Charge: 'Charge de la société', ChargeNature: 'Nature de charge', PennylaneItem: 'Envoi vers Pennylane', AccountingExport: 'Export comptable', Leave: 'Congé', LeaveAdjustment: 'Ajustement de congés', Message: 'Message', MessageReceipt: 'Accusé de lecture', Alert: 'Alerte',
  Appointment: 'Rendez-vous', Warning: 'Avertissement', MonthlyRating: 'Notation mensuelle', Device: 'Appareil', Session: 'Session', AlertUserState: 'Liste des notifications', ExpenseCategoryOption: 'Catégorie de frais',
  Equipment: 'Matériel', EquipmentAssignment: 'Affectation de matériel', EquipmentControl: 'Contrôle de matériel', DutySession: 'Service',
  CostCalculation: 'Calcul de trajet', CostYearSettings: 'Paramètres du prix de revient', CostContribution: 'Cotisation patronale', CostTravelRate: 'Barème de déplacement',
  AppSetting: 'Paramètre', FuelPrice: 'Prix du gazole', GpsPosition: 'Positions GPS (purge)', PersonalData: 'Données personnelles (purge)', AuditLog: "Journal d'audit",
};

/** LLD / LOA : état d'un contrat. « Échu » = date de fin dépassée alors que le contrat n'est pas clos : à régler. */
export const LEASE_STATUS: Labels = {
  ACTIVE: { text: 'En cours', tone: 'green', icon: Check },
  ENDING: { text: 'Fin proche', tone: 'gold', icon: Clock },
  ENDED: { text: 'Échu', tone: 'red', icon: TriangleAlert },
  INCOMPLETE: { text: 'À compléter', tone: 'gold', icon: File },
  CLOSED: { text: 'Terminé', tone: 'neutral', icon: Check },
};
export const LEASE_OUTCOME: Record<string, string> = { RETURNED: 'Véhicule restitué', PURCHASED: "Option d'achat levée" };
/** Rendez-vous RH : nature, état, et accusé de réception du conducteur (« lu et compris » dans sa messagerie). */
export const APPOINTMENT_KIND: Record<string, string> = { EVALUATION: 'Évaluation', FCO: 'Session FCO', MEDICAL: 'Visite médicale', OTHER: 'Autre' };
export const APPOINTMENT_STATUS: Labels = {
  PLANNED: { text: 'À venir', tone: 'blue', icon: Calendar },
  DONE: { text: 'Effectué', tone: 'green', icon: Check },
  CANCELLED: { text: 'Annulé', tone: 'neutral', icon: X },
  ABSENT: { text: 'Absent', tone: 'gold', icon: UserX },
  POSTPONED: { text: 'Reporté', tone: 'neutral', icon: CalendarClock },
  /** Pas un statut de la base : un rendez-vous « à venir » dont la date est passée. */
  OVERDUE: { text: 'À clôturer', tone: 'gold', icon: Clock },
};
export const ACK: Labels = {
  NOT_SENT: { text: 'Pas envoyé', tone: 'neutral', icon: Clock },
  SENT: { text: 'Envoyé', tone: 'gold', icon: Send },
  DELIVERED: { text: 'Reçu', tone: 'gold', icon: Send },
  READ: { text: 'Lu et compris', tone: 'green', icon: Check },
};
export const WARNING_STATE: Labels = {
  DRAFT: { text: 'Non envoyé', tone: 'gold', icon: Pencil },
  SENT: { text: 'Envoyé', tone: 'blue', icon: Send },
  ARCHIVED: { text: 'Archivé', tone: 'neutral', icon: File },
};
export const LEASE_DOCUMENTS: Record<string, string> = {
  CONTRAT_LOCATION: 'Contrat de location',
  ECHEANCIER_LOCATION: 'Échéancier',
  AVENANT_LOCATION: 'Avenant',
};

/** Notation mensuelle : les six critères, notés sur 10. */
export const RATING_CRITERION: Record<string, string> = {
  PONCTUALITE: 'Ponctualité',
  CONDUITE_ECO: 'Conduite économique',
  TEMPS_TRAVAIL: 'Respect du temps de travail',
  TEMPS_CONDUITE: 'Temps de conduite',
  COMMUNICATION_CLIENT: 'Communication client',
  RELATION_ENTREPRISE: "Relation avec l'entreprise",
};
export const RATING_CRITERIA = Object.keys(RATING_CRITERION);
/** Titres courts des colonnes. */
export const RATING_SHORT: Record<string, string> = {
  PONCTUALITE: 'Ponctualité',
  CONDUITE_ECO: 'Conduite éco',
  TEMPS_TRAVAIL: 'Temps travail',
  TEMPS_CONDUITE: 'Temps conduite',
  COMMUNICATION_CLIENT: 'Client',
  RELATION_ENTREPRISE: 'Entreprise',
};

/** Matériels (sangles, chaînes, extincteurs...). */
export const EQUIPMENT_CATEGORY: Record<string, string> = {
  STRAPS: 'Sangles',
  CHAINS: 'Chaînes',
  EXTINGUISHER: 'Extincteur',
  PALLET_JACK: 'Transpalette',
  VEST: 'Gilet',
  OTHER: 'Autre',
};
export const EQUIPMENT_CONDITION: Labels = {
  NEW: { text: 'Neuf', tone: 'green', icon: CircleCheck },
  GOOD: { text: 'Bon état', tone: 'green', icon: Check },
  WORN: { text: 'Usé', tone: 'gold', icon: TriangleAlert },
  OUT_OF_SERVICE: { text: 'Hors service', tone: 'neutral', icon: X },
};
/** État du contrôle périodique ; le délai (J-n) est ajouté à l'affichage. */
export const EQUIPMENT_CONTROL: Labels = {
  OK: { text: 'À jour', tone: 'green', icon: Check },
  SOON: { text: 'Contrôle proche', tone: 'gold', icon: Clock },
  OVERDUE: { text: 'Contrôle échu', tone: 'red', icon: TriangleAlert },
  NONE: { text: 'Sans contrôle', tone: 'neutral', icon: File },
};

/** « Contrôle échu : extincteur, sangles » pour l'avertissement d'une affectation. */
export const equipmentWarningText = (warnings: { category: string }[]) =>
  `Contrôle échu : ${[...new Set(warnings.map((w) => EQUIPMENT_CATEGORY[w.category].toLowerCase()))].join(', ')}`;

/** Journal d'audit : libellés des codes enregistrés, selon l'objet et le champ. */
const AUDIT_CODES: Record<string, Record<string, Labels | Record<string, string>>> = {
  User: { role: ROLES }, Driver: { status: DRIVER_STATUS, leaveOpeningUnit: LEAVE_UNIT }, DriverDocument: { type: DRIVER_DOCUMENTS }, VehicleDocument: { type: { ...VEHICLE_DOCUMENTS, ...LEASE_DOCUMENTS } },
  Truck: { status: VEHICLE_STATUS }, Trailer: { status: VEHICLE_STATUS }, VehicleCostSheet: { leaseOutcome: LEASE_OUTCOME }, Assignment: { status: ASSIGNMENT_STATUS }, Mission: { status: MISSION_STATUS },
  Inspection: { type: INSPECTION_TYPE }, Breakdown: { status: REPAIR_STATUS, category: BREAKDOWN_CATEGORY }, MaintenanceRequest: { status: REPAIR_STATUS, category: BREAKDOWN_CATEGORY },
  Waybill: { status: WAYBILL_STATUS }, Quote: { status: QUOTE_STATUS }, Invoice: { status: INVOICE_STATUS, type: INVOICE_TYPE, paymentStatus: PAYMENT_STATUS }, InvoiceReminder: { status: REMINDER_STATUS },
  Expense: { status: EXPENSE_STATUS, category: EXPENSE_CATEGORY }, Charge: { payment: CHARGE_PAYMENT }, PennylaneItem: { status: PENNYLANE_STATUS, kind: PENNYLANE_KIND },
  Leave: { status: LEAVE_STATUS, type: LEAVE_TYPE }, Alert: { status: ALERT_STATUS, type: ALERT_TYPE, sosNature: SOS_NATURE },
  Appointment: { status: APPOINTMENT_STATUS, kind: APPOINTMENT_KIND }, Equipment: { category: EQUIPMENT_CATEGORY, condition: EQUIPMENT_CONDITION }, MonthlyRating: { criterion: RATING_CRITERION },
};
export const auditWords = (entity: string) => (key: string, code: string): string | undefined => {
  const word = AUDIT_CODES[entity]?.[key]?.[code];
  return typeof word === 'string' ? word : word?.text;
};
