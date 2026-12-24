import type { ReturnMode } from './cost/types';
/** Réponses de l'API, limitées aux champs utilisés par le back-office. Les montants arrivent en texte. */
export type Role = 'SUPER_ADMIN' | 'EXPLOITATION' | 'RH' | 'PARC' | 'COMPTA' | 'CONDUCTEUR';

export interface SessionUser {
  id: string;
  email: string;
  role: Role;
  firstName: string;
  lastName: string;
}

/** D'où viennent les km prévus : calculés par itinéraire (estimation) ou saisis. */
export type KmSource = 'ROUTE' | 'MANUAL';

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** Conducteur tel qu'il apparaît dans les autres objets. */
export interface DriverRef {
  id: string;
  user: { firstName: string; lastName: string };
}
interface Ref {
  id: string;
  code: string;
}
interface NameRef {
  id: string;
  name: string;
}

export type DocumentState = 'VALID' | 'EXPIRING' | 'EXPIRED' | 'NO_EXPIRY';

export interface DocumentItem {
  id: string;
  type: string;
  number: string | null;
  issuedAt?: string | null;
  expiresAt: string | null;
  fileId: string | null;
  archivedAt: string | null;
  status: DocumentState;
  daysLeft: number | null;
}
export interface ExpiringDocument extends DocumentItem {
  driver: DriverRef;
}

export interface Driver {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  employeeNo: string | null;
  birthDate: string | null;
  hiredAt: string | null;
  contractType: string | null;
  address: string | null;
  photoId: string | null;
  status: 'ACTIVE' | 'SUSPENDED' | 'LEFT';
  /** Dernier jour du contrat, congés compris, si la personne est sortie ou va partir. */
  leftOn: string | null;
  /** Identité, documents et données RH effacés. */
  anonymizedAt?: string | null;
  documentStatus: DocumentState | null;
  documents: DocumentItem[];
}

export interface Activation {
  activationCode: string;
  activationExpiresAt: string;
}

export interface Device {
  id: string;
  name: string;
  platform: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** Camion ou remorque : les champs propres à l'un sont absents de l'autre. */
export interface Vehicle {
  id: string;
  code: string;
  plate: string;
  brand: string | null;
  model?: string;
  kind?: string;
  vin: string | null;
  firstRegisteredAt: string | null;
  /** Remorque : longueur utile du plancher, en mètres. */
  usefulLengthM?: string;
  mileageKm?: number;
  nextMaintenanceKm?: number | null;
  nextMaintenanceAt: string | null;
  status: string;
  photoId: string | null;
  documentStatus: DocumentState | null;
}
export interface VehicleDetail extends Vehicle {
  assignments: Omit<Assignment, 'from' | 'to'>[];
}

export interface Assignment {
  id: string;
  driverId: string;
  truckId: string;
  trailerId: string | null;
  startAt: string;
  endAt: string;
  status: string;
  forced: boolean;
  forceReason: string | null;
  byOffice: boolean;
  from: string;
  to: string;
  driver: DriverRef;
  truck: Ref;
  trailer: Ref | null;
  /** Matériels au contrôle échu sur le camion ou la remorque (avertissement, jamais bloquant). */
  equipmentWarnings?: { id: string; name: string; category: EquipmentCategory; vehicleCode: string; daysOverdue: number }[];
}

export interface Inspection {
  id: string;
  type: string;
  createdAt: string;
  mileageKm: number | null;
  fuelPercent: number | null;
  adBluePercent: number | null;
  checklist: { code: string; label: string; ok: boolean }[];
  hasDamage: boolean;
  comment: string | null;
  signatureId: string | null;
  signedAt: string | null;
  driver: DriverRef;
  truck: Ref | null;
  trailer: Ref | null;
  photos: { id: string; position: string; fileId: string }[];
}

/** Chargement groupé : plusieurs missions, même camion, même trajet. */
export interface LoadGroupInfo {
  id: string;
  reference: string;
  missions: { id: string; reference: string; status: string; client: string; route: string; loadingMeters: number | null }[];
}

export interface Mission {
  id: string;
  reference: string;
  clientId: string;
  driverId: string | null;
  pickupAddress: string;
  pickupCity: string;
  pickupAt: string;
  deliveryAddress: string;
  deliveryCity: string;
  deliveryAt: string;
  goods: string | null;
  weightKg: number | null;
  /** Mètres de plancher (MPL), en texte dans l'API. */
  loadingMeters?: string | null;
  loadGroupId?: string | null;
  /** Remplissage de la remorque ; `null` sans mètres de plancher ni groupe. */
  load?: {
    totalMeters: number;
    incomplete: boolean;
    capacityMeters: number;
    assumedCapacity: boolean;
    trailerCode: string | null;
    fillPercent: number;
    over: boolean;
    group: LoadGroupInfo | null;
    warnings: string[];
  } | null;
  instructions: string | null;
  pickupContactName: string | null;
  pickupContactPhone: string | null;
  deliveryContactName: string | null;
  deliveryContactPhone: string | null;
  status: string;
  startedAt: string | null;
  enRouteAt: string | null;
  arrivedAt: string | null;
  loadedAt: string | null;
  deliveredAt: string | null;
  /** Transport prévu (saisi au bureau ou repris d'un calcul de trajet) et réel (figé à la livraison, corrigeable) : sert au résultat de gestion. */
  plannedKm?: number | null;
  plannedKmSource?: KmSource | null;
  plannedDays?: number | null;
  plannedTollsCents?: number | null;
  costCalculationId?: string | null;
  returnMode?: ReturnMode;
  returnLoadedKm?: number | null;
  actualKm?: number | null;
  actualDays?: number | null;
  /** Jours du conducteur, seulement s'ils diffèrent de ceux du camion. */
  actualDriverDays?: number | null;
  actualTollsCents?: number | null;
  actualsFrozenAt?: string | null;
  /** Relevé GPS incomplet : km vus, trop faibles ; le prévu est compté tant que le réel n'est pas saisi. */
  gpsPartialKm?: number | null;
  client: NameRef;
  driver: DriverRef | null;
}

export interface LiveSession {
  sessionId: string;
  status: 'ACTIVE' | 'PAUSED';
  startedAt: string;
  driver: { id: string; firstName: string; lastName: string };
  truck: Ref & { plate: string };
  trailer: (Ref & { plate: string }) | null;
  position: { latitude: number; longitude: number; speedKmh: number | null; heading: number | null; recordedAt: string } | null;
  gpsLost: boolean;
}

export interface Alert {
  id: string;
  type: string;
  title: string;
  description: string | null;
  status: string;
  driverId: string | null;
  driver: DriverRef | null;
  sosNature: string | null;
  latitude: number | null;
  longitude: number | null;
  createdAt: string;
  daysLeft: number | null;
  vehicleDocument: { truck: Ref | null; trailer: Ref | null } | null;
  breakdownId?: string | null;
  maintenanceRequestId?: string | null;
  /** Camion d'un relevé kilométrique inhabituel ou d'une panne. */
  truck: Ref | null;
  /** Fin de contrat LLD / LOA : la fiche coûts, donc le véhicule. */
  costSheet?: { holding: string; lessor: string | null; truck: Ref | null; trailer: Ref | null } | null;
  /** Contrôle périodique d'un matériel. */
  equipmentId?: string | null;
  equipment?: { id: string; name: string; category: EquipmentCategory } | null;
  /** Prescription d'une facture impayée. */
  invoiceId?: string | null;
  /** Photos d'un SOS. */
  photos: { id: string }[];
  handledBy?: { firstName: string; lastName: string } | null;
  resolutionNote?: string | null;
  closedAt: string | null;
  /** Heure à laquelle l'utilisateur connecté l'a lue (centre de notifications) ; null = non lue. */
  readAt?: string | null;
}

export type LeaveUnit = 'OUVRABLES' | 'OUVRES';
/** Compteur de congés payés, recalculé à chaque lecture (estimation). acquis - pris - en attente = restant. */
export interface LeaveCounter {
  unit: LeaveUnit;
  /** Début du calcul ; null : date d'entrée inconnue. */
  from: string | null;
  countedUntil: string | null;
  opening: number;
  adjustments: number;
  periods: { label: string; from: string; to: string; acquired: number; closed: boolean }[];
  lost: number;
  acquired: number;
  taken: number;
  pending: number;
  remaining: number;
  /** Jours de périodes dont l'année de prise est finie : à reporter ou à solder. */
  overdue: number;
  /** Solde initial à saisir ou date d'entrée manquante. */
  toVerify: boolean;
}
export interface LeaveCounterDetail {
  note: string;
  rounding: string;
  counter: LeaveCounter;
  hiredAt: string | null;
  leftOn: string | null;
  opening: { days: number; on: string; unit: LeaveUnit } | null;
  adjustments: { id: string; effectiveOn: string; days: number; unit: LeaveUnit; reason: string; createdAt: string; createdBy: { firstName: string; lastName: string } }[];
}
export interface LeaveCounterRow { id: string; employeeNo: string | null; hiredAt: string | null; user: { firstName: string; lastName: string }; counter: LeaveCounter }
export interface LeaveRules { unit: LeaveUnit; periodStartMonth: number; carryOver: 'KEEP' | 'EXPIRE'; carryOverMonths: number }

export interface Leave {
  id: string;
  type: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  startDate: string;
  endDate: string;
  days: number;
  comment: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  driverId: string;
  driver: DriverRef & { leftOn?: string | null };
  decidedBy: { firstName: string; lastName: string } | null;
  /** Congés payés : unité choisie ; autres absences : jours ouvrés. */
  unit?: LeaveUnit;
  /** Arrêt maladie lié au travail (accident, maladie professionnelle). */
  workRelated: boolean;
  /** Compteur du conducteur, pour un congé payé. */
  counter?: LeaveCounter | null;
  /** Demande en attente qui dépasse le solde : signalé, jamais bloquant. */
  excess?: { days: number; available: number; projected: number } | null;
  /** Demande en attente : autres conducteurs absents et missions déjà données sur la période. */
  impact: { absent: number; missions: number } | null;
}

type VehicleRef = Ref & { plate: string; status: string };
interface Repair {
  id: string;
  description: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'CLOSED';
  resolution: string | null;
  createdAt: string;
  closedAt: string | null;
  /** Coût de l'intervention HT (centimes) : renvoyé seulement au parc, à la compta et à l'administration. */
  costHtCents?: number | null;
  truck: VehicleRef | null;
  trailer: VehicleRef | null;
  handledBy: { firstName: string; lastName: string } | null;
}
export interface Breakdown extends Repair {
  category: string;
  immobilized: boolean;
  driver: { id: string; user: { firstName: string; lastName: string; phone: string | null } };
  photos: { id: string }[];
  maintenanceRequests: { id: string; status: string; description: string }[];
}
export interface MaintenanceRequest extends Repair {
  /** Absent : demande ouverte par le parc. */
  driver: Breakdown['driver'] | null;
  breakdown: { id: string; category: string } | null;
}

export interface Expense {
  id: string;
  category: string;
  /** Libellé à jour (catégorie renommée ou ajoutée dans les Paramètres). */
  categoryLabel?: string;
  amountTtc: string;
  /** TVA de la note, si le conducteur ou la comptabilité l'a saisie. */
  vatAmount: string | null;
  spentAt: string;
  comment: string | null;
  receiptId: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REIMBURSED';
  rejectionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
  reimbursedAt: string | null;
  driver: DriverRef;
  decidedBy: { firstName: string; lastName: string } | null;
}
export type ExpensePage = Page<Expense> & { totalTtc: string };

export interface Message {
  id: string;
  subject: string | null;
  body: string;
  createdAt: string;
  sender: { firstName: string; lastName: string };
  receipts: { deliveredAt: string | null; readAt: string | null; driver: DriverRef }[];
  readCount: number;
}

export interface Client {
  id: string;
  name: string;
  siret: string | null;
  vatNumber: string | null;
  address: string;
  postalCode: string;
  city: string;
  country: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  paymentTermsDays: number;
  isActive: boolean;
}

export interface Contract {
  id: string;
  number: string;
  clientId: string;
  label: string | null;
  startDate: string;
  endDate: string | null;
  paymentTermsDays: number | null;
  fileId: string | null;
}

export interface Waybill {
  id: string;
  number: string | null;
  clientId: string | null;
  contractId: string | null;
  missionId: string | null;
  clientHint: string | null;
  hasReserve: boolean;
  reserveReason: string | null;
  status: 'TO_ASSIGN' | 'ASSIGNED' | 'DISCARDED';
  discardedAt: string | null;
  discardReason: string | null;
  scannedAt: string;
  driver: DriverRef;
  client: NameRef | null;
  contract: { id: string; number: string } | null;
  mission: { id: string; reference: string; pickupCity: string; deliveryCity: string } | null;
  loadingMeters?: string | null;
  pages: { id: string; kind: 'DOCUMENT' | 'CARGO' | 'RESERVE'; position: number; fileId: string }[];
  invoiced: boolean;
  /** Autres lettres qui sont peut-être la même, scannée une deuxième fois. */
  twins: { id: string; number: string | null; scannedAt: string }[];
}

export interface Line {
  designation: string;
  quantity: string | number;
  unit: string | null;
  unitPriceHt: string | number;
  vatRate: string | number;
  /** Mètres de plancher (MPL), imprimés sous la désignation. */
  loadingMeters?: string | number | null;
  waybillId?: string | null;
  waybill?: { id: string; number: string | null } | null;
  /** Devis seulement : calcul de trajet relié (prix de revient interne, jamais sur le PDF du client). */
  costCalculationId?: string | null;
  costCalculation?: { id: string; label: string | null; origin: string; destination: string; totalCostCents: number; createdAt: string } | null;
  profit?: QuoteProfit | null;
}

export type MarginLevel = 'NEGATIVE' | 'LOW' | 'OK';
/** Montants en centimes. */
export interface QuoteProfit {
  costCents: number;
  priceCents: number;
  marginCents: number;
  marginPercent: number | null;
  level: MarginLevel;
}

interface Totals {
  totalHt: string;
  totalVat: string;
  totalTtc: string;
}

export interface Quote extends Totals {
  id: string;
  number: string;
  clientId: string;
  issueDate: string;
  validUntil: string;
  status: string;
  notes: string | null;
  client: NameRef & { email?: string | null };
  lines: Line[];
  invoice: { id: string; number: string | null; status: string } | null;
  updatedAt: string;
  /** Sur les seules lignes reliées à un calcul ; `null` si aucune. */
  profitability?: (QuoteProfit & { linkedLines: number; totalLines: number; alertPpm: number }) | null;
}

export interface Invoice extends Totals {
  id: string;
  type: 'INVOICE' | 'CREDIT_NOTE';
  number: string | null;
  status: 'DRAFT' | 'ISSUED';
  clientId: string;
  contractId: string | null;
  issueDate: string | null;
  dueDate: string | null;
  vatExemptionNote: string | null;
  paymentStatus: 'UNPAID' | 'PARTIAL' | 'PAID' | 'CREDITED';
  paidAmount: string;
  creditedTtc: string;
  creditReason: string | null;
  balanceDue: string;
  createdAt: string;
  updatedAt: string;
  client: NameRef & { email: string | null };
  contract: { id: string; number: string } | null;
  quote: { id: string; number: string } | null;
  creditedInvoice: { id: string; number: string } | null;
  creditNotes: { id: string; number: string | null; status: string; totalTtc: string }[];
  payments: { id: string; amount: string; paidOn: string; method: string | null; reference: string | null }[];
  lines: Line[];
}

// ---------- Charges de la société ----------
export type ChargePayment = 'CARD' | 'TRANSFER' | 'DIRECT_DEBIT' | 'CHEQUE' | 'CASH' | 'OTHER';
export interface ChargeNature {
  id: string;
  label: string;
  active: boolean;
  /** Déjà comprise dans les frais de structure : suivie, mais pas recomptée dans le résultat de gestion. */
  inStructure: boolean;
  requiresComment: boolean;
  used: number;
}
export interface Charge {
  id: string;
  spentOn: string;
  nature: { id: string; label: string; inStructure: boolean };
  supplier: string;
  amountTtcCents: number;
  vatCents: number | null;
  payment: ChargePayment;
  paidBy: string;
  comment: string | null;
  receipt: { id: string; mimeType: string; originalName: string } | null;
  missingReceipt: boolean;
  duplicate: boolean;
  /** Sur la fiche seulement : les autres charges de même date, montant et fournisseur. */
  twins?: { id: string; comment: string | null; createdAt: string }[];
  cancelledAt: string | null;
  cancelReason: string | null;
  cancelledBy: { firstName: string; lastName: string } | null;
  createdBy: { firstName: string; lastName: string } | null;
  createdAt: string;
}
export interface ChargeChecks { noReceipt: number; duplicates: number; total: number }
export interface ChargeTotals {
  year: number;
  /** Total TTC par mois, janvier en premier. */
  months: number[];
  totalCents: number;
  vatCents: number;
  count: number;
  natures: { id: string; label: string; inStructure: boolean; months: number[]; totalCents: number; count: number }[];
}

export type ReminderStatus = 'SENDING' | 'SENT' | 'FAILED' | 'PREPARED';
/** Relance d'une facture ; niveau 4 = projet de mise en demeure (PDF). */
export interface Reminder {
  id: string;
  level: number;
  name: string;
  status: ReminderStatus;
  automatic: boolean;
  toEmail: string | null;
  subject: string;
  amountDueCents: number;
  penaltyCents: number | null;
  feeCents: number | null;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  letterId: string | null;
}
export interface ReminderSummary {
  id: string;
  number: string;
  client: NameRef & { email: string | null };
  issueDate: string;
  dueDate: string;
  daysLate: number;
  totalTtcCents: number;
  balanceDueCents: number;
  disputedAt: string | null;
  disputeReason: string | null;
  last: Reminder | null;
  failed: boolean;
  /** Envoi incertain : le bureau doit dire si le message est parti. */
  toCheck: boolean;
  next: { level: number; name: string; on: string; ready: boolean } | null;
  limitation: { from: string; delivered: boolean; on: string; step: number | null } | null;
}
export type ReminderView = 'ALL' | 'READY' | 'WAITING' | 'DISPUTE';
export interface ReminderList {
  automatic: boolean;
  counts: Record<ReminderView, number>;
  toCheck: number;
  totalDueCents: number;
  items: ReminderSummary[];
}
export interface InvoiceReminders extends ReminderSummary {
  email: string | null;
  penaltyRate: number;
  penaltyCents: number;
  feeCents: number;
  draftCreditNotes: number;
  levels: { level: number; name: string; days: number; status: ReminderStatus | null; refusal: string | null; subject: string; body: string }[];
  history: (Reminder & { body: string; createdBy: { firstName: string; lastName: string } | null })[];
}
export interface ReminderSettings {
  automatic: boolean;
  penaltyRate: number;
  levels: { level: number; days: number; name: string; subject: string; body: string }[];
}

/** Liaison Pennylane ; `available: false` : aucun jeton sur le serveur, tout le module est masqué. */
export type PennylaneView = 'TODO' | 'QUEUE' | 'ERROR' | 'SENT';
export type PennylaneState = { available: false } | {
  available: true;
  enabled: boolean;
  automatic: boolean;
  charges: boolean;
  startOn: string | null;
  companyName: string | null;
  counts: Record<PennylaneView, number>;
  chargesWithoutReceipt: number;
  /** Statuts de paiement qui restent à relire. */
  reading: number;
  busy: boolean;
  problem: { message: string; at: string } | null;
};
export interface PennylaneDocument {
  /** Identifiant de la facture ou de la charge. */
  id: string;
  itemId: string | null;
  kind: 'INVOICE' | 'CREDIT_NOTE' | 'CHARGE';
  label: string;
  party: string;
  date: string;
  amountTtcCents: number;
  status?: 'PENDING' | 'SENDING' | 'SENT' | 'ERROR';
  error?: string | null;
  attempts?: number;
  nextAttemptAt?: string;
  sentAt?: string | null;
  automatic?: boolean;
  changed?: 'CANCELLED' | 'MODIFIED' | null;
  remote?: { status: string | null; paid: boolean | null; dueCents: number | null; readAt: string | null } | null;
  localPaymentStatus?: string | null;
}
export interface AccountingSummary {
  month: string;
  invoices: number;
  invoicesTtcCents: number;
  creditNotes: number;
  creditNotesTtcCents: number;
  charges: number;
  chargesTtcCents: number;
  chargesWithoutReceipt: number;
  payments: number;
  paymentsCents: number;
}

/** Ligne du journal d'audit (SUPER_ADMIN). Les positions GPS n'y figurent jamais. */
export interface AuditEntry {
  id: string;
  createdAt: string;
  action: string;
  entity: string;
  entityId: string | null;
  ip: string | null;
  before: unknown;
  after: unknown;
  user: { email: string; firstName: string; lastName: string } | null;
}

export interface AuditFilterValues {
  entities: string[];
  actions: string[];
  users: { id: string; email: string; firstName: string; lastName: string }[];
}

/** Note interne RH sur un conducteur (SUPER_ADMIN et RH seulement). */
export interface DriverNote {
  id: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  author: { id: string; firstName: string; lastName: string };
}

/** Contrat LLD / LOA d'un véhicule (écran du parc). Argent en centimes, coût du km supplémentaire en Mc. */
export interface Lease {
  id: string;
  kind: 'truck' | 'trailer';
  vehicleId: string;
  code: string;
  plate: string;
  holding: 'LLD' | 'LOA';
  lessor: string | null;
  contractNumber: string | null;
  monthlyRentCents: number;
  startDate: string | null;
  endDate: string | null;
  daysLeft: number | null;
  status: 'ACTIVE' | 'ENDING' | 'ENDED' | 'INCOMPLETE' | 'CLOSED';
  durationMonths: number | null;
  monthsElapsed: number | null;
  contractKm: number | null;
  contractKmPerYear: number | null;
  startKm: number | null;
  currentKm: number | null;
  drivenKm: number | null;
  extraKmMc: number | null;
  projectedKm: number | null;
  projectedOverrunCents: number | null;
  contact: { name: string | null; phone: string | null; email: string | null };
  /** Issue d'un contrat terminé : restitué ou acheté (une prolongation ne ferme rien). */
  outcome: 'RETURNED' | 'PURCHASED' | null;
  closedOn: string | null;
  closeNote: string | null;
  purchase: { priceCents: number | null; amortizationYears: number | null; residualValueCents: number | null } | null;
  /** false : fiche coûts inactive (véhicule restitué), elle ne compte plus dans le prix de revient. */
  active: boolean;
  toVerify: boolean;
}

export interface LeaseSummary {
  count: number;
  endingSoon: number;
  monthlyRentCents: number;
  next: { kind: 'truck' | 'trailer'; vehicleId: string; code: string; endDate: string; daysLeft: number } | null;
}

/** Accusé de réception d'un rendez-vous ou d'un avertissement : il se lit sur le message envoyé au conducteur. */
export interface Ack {
  state: 'NOT_SENT' | 'SENT' | 'DELIVERED' | 'READ';
  deliveredAt: string | null;
  readAt: string | null;
}

export interface Appointment {
  id: string;
  driverId: string;
  driver: DriverRef;
  kind: 'EVALUATION' | 'FCO' | 'MEDICAL' | 'OTHER';
  status: 'PLANNED' | 'DONE' | 'CANCELLED' | 'ABSENT' | 'POSTPONED';
  /** « À clôturer » : encore à venir, mais la date est passée. */
  overdue: boolean;
  /** « Marquer effectué » possible : à partir du jour du rendez-vous. */
  canComplete: boolean;
  subject: string;
  scheduledAt: string;
  location: string | null;
  notes: string | null;
  sentAt: string | null;
  doneAt: string | null;
  cancelReason: string | null;
  closedAt: string | null;
  /** Motif d'un report ou note d'une absence. */
  closeNote: string | null;
  postponedFrom: { id: string; scheduledAt: string } | null;
  postponedTo: { id: string; scheduledAt: string } | null;
  documentId: string | null;
  document: { id: string; type: string; expiresAt: string | null } | null;
  createdBy: { firstName: string; lastName: string } | null;
  ack: Ack;
  /** Modifié depuis l'envoi : le conducteur a encore l'ancienne version. */
  changedSinceSent: boolean;
}

export interface Warning {
  id: string;
  driverId: string;
  driver: DriverRef;
  reason: string;
  description: string | null;
  occurredAt: string;
  documentHandedOn: string | null;
  sentAt: string | null;
  archivedAt: string | null;
  createdBy: { firstName: string; lastName: string } | null;
  archivedBy: { firstName: string; lastName: string } | null;
  /** Envoyé : plus modifiable, seulement archivable. */
  locked: boolean;
  ack: Ack;
}

export interface FcoRow {
  driver: DriverRef & { status: string };
  documents: { id: string; type: 'FCO' | 'FIMO_CQC'; expiresAt: string | null; status: 'VALID' | 'EXPIRING' | 'EXPIRED' | 'NO_EXPIRY'; daysLeft: number | null }[];
  due: { type: 'FCO' | 'FIMO_CQC'; expiresAt: string | null; status: 'VALID' | 'EXPIRING' | 'EXPIRED' | 'NO_EXPIRY'; daysLeft: number | null } | null;
  session: Appointment | null;
  renewedDocument: { id: string; type: string; expiresAt: string | null } | null;
}

export interface FcoSummary {
  total: number;
  expired: number;
  expiring: number;
  planned: number;
  toPlan: number;
}

// ---------- Notation mensuelle (RH et administrateur seulement) ----------
export type RatingCriterion = 'PONCTUALITE' | 'CONDUITE_ECO' | 'TEMPS_TRAVAIL' | 'TEMPS_CONDUITE' | 'COMMUNICATION_CLIENT' | 'RELATION_ENTREPRISE';

export interface Rating {
  id: string;
  driverId: string;
  /** AAAA-MM. */
  month: string;
  globalScore: number;
  scores: { criterion: RatingCriterion; score: number; coefficient: number; comment: string | null }[];
  ratedBy: { firstName: string; lastName: string } | null;
  updatedAt: string;
}

export type RatingCoefficients = Record<RatingCriterion, number>;

export interface RatingMonth {
  month: string;
  coefficients: RatingCoefficients;
  summary: { drivers: number; rated: number; average: number | null };
  items: { driver: DriverRef & { status: string }; rating: Rating | null; previous: number | null }[];
}

export interface RatingHistory {
  driver: DriverRef & { status: string };
  coefficients: RatingCoefficients;
  series: { month: string; rating: Rating | null }[];
  average: number | null;
}

// ---------- Matériels ----------
export type EquipmentCategory = 'STRAPS' | 'CHAINS' | 'EXTINGUISHER' | 'PALLET_JACK' | 'VEST' | 'OTHER';
export type EquipmentCondition = 'NEW' | 'GOOD' | 'WORN' | 'OUT_OF_SERVICE';

export interface EquipmentVehicle {
  kind: 'truck' | 'trailer';
  id: string;
  code: string;
  plate: string;
}

export interface Equipment {
  id: string;
  category: EquipmentCategory;
  name: string;
  serialNumber: string | null;
  purchasedAt: string | null;
  valueCents: number | null;
  condition: EquipmentCondition;
  notes: string | null;
  controlEveryMonths: number | null;
  nextControlAt: string | null;
  /** Où il est affecté en ce moment. */
  current: { id: string; since: string; vehicle: EquipmentVehicle | null } | null;
  /** Contrôle : NONE sans date, OK, SOON à 30 jours ou moins, OVERDUE échu. */
  control: { status: 'NONE' | 'OK' | 'SOON' | 'OVERDUE'; daysLeft: number | null };
}

export interface EquipmentDetail extends Equipment {
  history: { id: string; startedAt: string; endedAt: string | null; note: string | null; vehicle: EquipmentVehicle | null; assignedBy: { firstName: string; lastName: string } | null }[];
  controls: { id: string; performedAt: string; nextControlAt: string | null; note: string | null; file: { id: string; originalName: string; mimeType: string } | null; createdBy: { firstName: string; lastName: string } | null }[];
}

export interface EquipmentPage extends Page<Equipment> {
  summary: { total: number; overdue: number; dueSoon: number; unassigned: number };
}

// ---------- Résultat de gestion (estimé) ----------
export type ProfitPeriod = 'day' | 'week' | 'month' | 'year';
export type ProfitLevel = 'NEGATIVE' | 'LOW' | 'OK' | null;
interface ProfitFigures {
  resultCents: number;
  resultPercent: number | null;
  level: ProfitLevel;
}
export interface ProfitTruckRow extends ProfitFigures {
  /** Absent : la ligne « Non rattaché » (chiffre d'affaires sans camion). */
  truckId: string | null;
  code: string;
  plate: string | null;
  missions: number;
  revenueCents: number;
  missionCostCents: number;
  maintenanceCents: number;
  expensesCents: number;
  chargesCents: number;
  idleCents: number;
  idleDays: number;
  costCents: number;
}
export interface ProfitClientRow extends ProfitFigures {
  clientId: string;
  name: string;
  revenueCents: number;
  unlinkedCents: number;
  costCents: number;
}
export interface ProfitMissionRow extends ProfitFigures {
  id: string;
  reference: string;
  client: string;
  route: string;
  deliveredAt: string | null;
  truck: string | null;
  revenueCents: number;
  costCents: number;
  /** OK : chiffrée ; MISSING : non chiffrée ; EARLIER : coût déjà compté à la période de la première facture. */
  costStatus: 'OK' | 'MISSING' | 'EARLIER';
  costNote: string | null;
  basis: 'REEL' | 'PREVU';
  /** Km de l'aller ; le retour est compté à part (`returnKm` : km à vide, 0 en retour chargé où le coût est réparti). */
  km: number;
  returnMode: ReturnMode;
  returnKm: number;
  returnRatePpm: number | null;
  totalKm: number;
  days: number;
  /** Jours du conducteur : les mêmes, sauf relais ou changement de camion dans la journée. */
  driverDays: number;
  tollsCents: number;
  transport: ProfitTransport;
  /** Chargement groupé : part de cette mission dans le coût du trajet. */
  group?: { reference: string; missions: number; totalCostCents: number; basis: 'MPL' | 'EQUAL'; sharePercent: number; severalTrucks: boolean } | null;
}
/** Transport prévu et réel d'une mission, tel que la compta peut le corriger. */
export interface ProfitTransport {
  plannedKm: number | null;
  plannedKmSource?: KmSource | null;
  plannedDays: number | null;
  plannedTollsCents: number | null;
  actualKm: number | null;
  actualDays: number | null;
  actualDriverDays: number | null;
  actualTollsCents: number | null;
  loadingMeters: number | null;
  costCalculationId: string | null;
  returnMode: ReturnMode;
  returnLoadedKm: number | null;
  /** Relevé GPS incomplet : km vus, trop faibles pour servir de réel. */
  gpsPartialKm: number | null;
}
export interface ProfitTrend {
  kind: ProfitPeriod;
  points: { from: string; label: string; revenueCents: number; costCents: number; resultCents: number; resultPercent: number | null }[];
}
export interface PendingMission {
  id: string;
  reference: string;
  client: string;
  route: string;
  deliveredAt: string | null;
  costCents: number;
  costStatus: 'OK' | 'MISSING';
  costNote: string | null;
  transport: ProfitTransport;
}
export interface Profitability extends ProfitFigures {
  title: string;
  disclaimer: string;
  estimateNote: string;
  period: { kind: ProfitPeriod; from: string; to: string; label: string };
  toVerify: boolean;
  revenueCents: number;
  invoicedCents: number;
  creditedCents: number;
  unlinkedCents: number;
  costs: { missionsCents: number; maintenanceCents: number; expensesCents: number; chargesCents: number; idleCents: number; totalCents: number };
  missionCount: number;
  unpricedMissions: number;
  cash: { collectedCents: number; outstandingCents: number; outstandingPeriodCents: number };
  includedExpensesCents: number;
  includedChargesCents: number;
  estimatedHtExpenses: number;
  idle: { workingDays: number; days: number; cents: number };
  byTruck: ProfitTruckRow[];
  byClient: ProfitClientRow[];
  byMission: ProfitMissionRow[];
  notInvoiced: { count: number; shown: number; costCents: number; missions: PendingMission[] };
  warnings: string[];
}


// ---------- Paramètres (administrateur) ----------
export interface AppUser {
  id: string;
  email: string;
  role: Role;
  firstName: string;
  lastName: string;
  phone: string | null;
  isActive: boolean;
  activationExpiresAt: string | null;
  driver: { id: string } | null;
}

export interface DocumentTypeSetting {
  type: string;
  label: string;
  thresholds: number[];
  custom: boolean;
  blocking: boolean;
}
export interface DocumentSettings {
  defaults: number[];
  types: DocumentTypeSetting[];
}

export interface ExpenseCategoryOption {
  id: string;
  code: string;
  label: string;
  active: boolean;
  system: boolean;
  /** Déjà dans le prix de revient estimé : jamais ajoutée au résultat de gestion. */
  includedInEstimate: boolean;
  used: number;
}

export interface ChecklistItem {
  code?: string;
  label: string;
}
export interface Checklists {
  truck: ChecklistItem[];
  trailer: ChecklistItem[];
}

export type TemplateKey = 'invoiceFooter' | 'quoteFooter' | 'invoiceEmail';
export interface TemplateSettings {
  values: Record<TemplateKey, string>;
  defaults: Record<TemplateKey, string>;
  variables: Record<TemplateKey, Record<string, string>>;
}

/** État des sauvegardes (`GET /health/backup`, en production) : dernière copie sur le serveur, et hors du serveur. */
export interface BackupHealth {
  /** `damaged` : le contrôle hebdomadaire a trouvé des copies abîmées. */
  local: 'ok' | 'late' | 'none' | 'damaged';
  remote: 'ok' | 'late' | 'none' | 'off';
}
