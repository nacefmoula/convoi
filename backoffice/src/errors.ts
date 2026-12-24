/**
 * Messages d'erreur de l'API, en clair. L'API répond en français quand c'est une règle métier (« Ce camion est déjà affecté ») :
 * ce texte est gardé tel quel. Les messages techniques (noms de champs, anglais) ne doivent jamais arriver à l'écran : ils sont traduits ici.
 */

/** Nom du champ dans l'API -> nom lisible, le même que sur le formulaire. */
const FIELDS: Record<string, string> = {
  email: 'L’adresse e-mail', password: 'Le mot de passe', firstName: 'Le prénom', lastName: 'Le nom', name: 'Le nom', phone: 'Le téléphone',
  employeeNo: 'Le matricule', birthDate: 'La date de naissance', address: 'L’adresse', city: 'La ville', postalCode: 'Le code postal', siret: 'Le SIRET', vatNumber: 'Le n° de TVA',
  code: 'Le code', plate: 'L’immatriculation', mileageKm: 'Le kilométrage', vin: 'Le numéro VIN', serialNumber: 'Le numéro de série',
  truckId: 'Le camion', trailerId: 'La remorque', driverId: 'Le conducteur', driverIds: 'Les conducteurs', clientId: 'Le client', missionId: 'La mission',
  from: 'La date de début', to: 'La date de fin', date: 'La date', dueDate: 'L’échéance', validUntil: 'La date de validité', expiresAt: 'La date d’expiration',
  pickupAt: 'La date d’enlèvement', deliveryAt: 'La date de livraison', pickupCity: 'La ville d’enlèvement', deliveryCity: 'La ville de livraison',
  origin: 'Le lieu de départ', destination: 'Le lieu d’arrivée', outKm: 'Le nombre de km de l’aller', returnKm: 'Le nombre de km du retour', otherKm: 'Le nombre de km de l’autre mission',
  outDays: 'Le nombre de jours de l’aller', returnDays: 'Le nombre de jours du retour', otherDays: 'Le nombre de jours de l’autre mission',
  tollsCents: 'Le montant des péages', returnTollsCents: 'Le montant des péages du retour', extraFeesCents: 'Le montant des frais', priceCents: 'Le prix proposé', fuelPriceTtcMc: 'Le prix du gazole',
  spentOn: 'La date', natureId: 'La nature', supplier: 'Le fournisseur', amountTtcCents: 'Le montant TTC', vatCents: 'La TVA', payment: 'Le moyen de paiement', paidBy: 'Le champ Payé par',
  amount: 'Le montant', vatAmount: 'La TVA', quantity: 'La quantité', unitPrice: 'Le prix unitaire', unitPriceHt: 'Le prix unitaire', designation: 'La désignation', vatRate: 'Le taux de TVA', lines: 'Les lignes',
  reason: 'Le motif', comment: 'Le commentaire', body: 'Le message', subject: 'L’objet', label: 'Le nom', description: 'La description', status: 'Le statut', type: 'Le type',
  plannedKm: 'Les km prévus', plannedDays: 'Les jours prévus', plannedTollsCents: 'Les péages prévus', actualKm: 'Les km réels', actualDays: 'Les jours réels', actualDriverDays: 'Les jours du conducteur', actualTollsCents: 'Les péages réels',
  // Coûts d'un véhicule et contrat de location
  holding: 'Le mode de détention', monthlyRentCents: 'Le loyer mensuel', rentMonths: 'La durée du contrat', rentStartDate: 'Le début du contrat', rentEndDate: 'La fin du contrat',
  purchasePriceCents: 'Le prix d’achat', amortizationYears: 'La durée d’amortissement', residualValueCents: 'La valeur résiduelle',
  insuranceAnnualCents: 'L’assurance par an', taxesAnnualCents: 'Les taxes par an', parkingAnnualCents: 'Le stationnement par an',
  consumptionDeciL: 'La consommation', annualKm: 'Les km annuels prévus', tyreSetCents: 'Le prix d’un train de pneus', tyreLifeKm: 'La durée de vie des pneus',
  maintenanceAnnualCents: 'Le budget annuel d’entretien', maintenancePerKmMc: 'L’entretien au km',
  lessor: 'L’organisme', contractNumber: 'Le n° de contrat', contractKm: 'Les km du contrat', contractKmPerYear: 'Les km par an', contractStartKm: 'Le compteur au début', extraKmMc: 'Le coût du km supplémentaire', outcome: 'L’issue du contrat',
  // Coût employeur
  baseMonthlyCents: 'Le salaire brut mensuel', overtimeMonthlyCents: 'Le montant des heures supplémentaires', seniorityBonusAnnualCents: 'La prime d’ancienneté',
  thirteenthMonthAnnualCents: 'Le 13e mois', otherBonusesAnnualCents: 'Le montant des autres primes', benefitsAnnualCents: 'Le montant des avantages', reductionsAnnualCents: 'Le montant des réductions de cotisations',
  travelMeals: 'Le nombre de repas', travelSnacks: 'Le nombre de casse-croûte', travelNights: 'Le nombre de découchers', travelGrandDeplacement: 'Le nombre de grands déplacements',
  travelDirectAnnualCents: 'Le montant des frais de déplacement', atmpRatePpm: 'Le taux AT/MP',
  // Paramètres du prix de revient
  workedDays: 'Le nombre de jours travaillés', annualHours: 'Le nombre d’heures par an', pmssMonthlyCents: 'Le plafond de la Sécurité sociale', structureCostCents: 'Le montant des frais de structure',
  emptyKmRatePpm: 'La part de km à vide', marginAlertPpm: 'Le seuil d’alerte de marge', fuelZone: 'Le champ Départements', manualFuelPriceTtcMc: 'Le prix de la carte carburant', fuelVatRatePpm: 'Le taux de TVA du carburant',
  ticpeRefundCentsPerHl: 'Le remboursement TICPE', fuelCardDiscountPpm: 'La remise de la carte', priceTtcMc: 'Le prix du litre', zone: 'La zone', day: 'Le jour', year: 'L’année', targetYear: 'L’année',
  ratePpm: 'Le taux', base: 'L’assiette', ceilingPmssMilli: 'Le plafond', amountCents: 'Le montant', source: 'La source',
  // Clients, missions, factures
  country: 'Le pays', contactName: 'Le nom du contact', contactPhone: 'Le téléphone du contact', contactEmail: 'L’e-mail du contact', paymentTermsDays: 'Le délai de paiement',
  pickupAddress: 'L’adresse d’enlèvement', pickupContactName: 'Le contact à l’enlèvement', pickupContactPhone: 'Le téléphone à l’enlèvement',
  deliveryAddress: 'L’adresse de livraison', deliveryContactName: 'Le contact à la livraison', deliveryContactPhone: 'Le téléphone à la livraison',
  goods: 'La marchandise', loadingMeters: 'Le nombre de mètres de plancher', usefulLengthM: 'La longueur utile', missionIds: 'Les missions', weightKg: 'Le poids', instructions: 'Le champ Consignes', returnMode: 'Le mode de retour', returnLoadedKm: 'Le nombre de km du chargement au retour',
  contractId: 'Le contrat', vatExemptionNote: 'La mention d’exonération', paidOn: 'La date du règlement', method: 'Le mode de règlement', reference: 'La référence', unit: 'L’unité', reserveReason: 'Le motif de la réserve',
  penaltyRate: 'Le taux des pénalités', levels: 'Les niveaux de relance', days: 'Le nombre de jours de retard', sentOn: 'La date d’envoi',
  // Parc, personnel, divers
  number: 'Le numéro', startDate: 'La date de début', endDate: 'La date de fin', issuedAt: 'La date de délivrance', hiredAt: 'La date d’embauche', contractType: 'Le type de contrat',
  brand: 'La marque', model: 'Le modèle', nextMaintenanceKm: 'Le kilométrage du prochain entretien', kind: 'Le type', category: 'La catégorie',
  purchasedAt: 'La date d’achat', valueCents: 'La valeur', condition: 'L’état', controlEveryMonths: 'La périodicité du contrôle', nextControlAt: 'La date du prochain contrôle', performedAt: 'La date du contrôle',
  resolution: 'Le travail effectué', costHtCents: 'Le coût HT', amountTtc: 'Le montant TTC', spentAt: 'La date de la dépense', leftOn: 'La date de sortie', on: 'La date', periodStartMonth: 'Le début de période', carryOverMonths: 'Le délai de report',
  scheduledAt: 'La date du rendez-vous', location: 'Le lieu', occurredAt: 'La date des faits', documentHandedOn: 'La date de remise du document',
  score: 'La note', role: 'Le rôle', note: 'Le commentaire', notes: 'Les notes', message: 'Le message', thresholds: 'Le champ Délais d’alerte',
  invoiceFooter: 'Le pied de page des factures', quoteFooter: 'Le pied de page des devis', invoiceEmail: 'Le texte de l’e-mail',
};

/** Unité d'un champ, d'après la fin de son nom dans l'API : diviseur et symbole. */
const UNITS: [RegExp, number, string][] = [
  [/CentsPerHl$/, 100, '€/hl'], [/Cents$/, 100, '€'], [/^(maintenancePerKm|extraKm)Mc$/, 100_000, '€/km'], [/Mc$/, 100_000, '€/L'],
  [/Ppm$/, 10_000, '%'], [/DeciL$/, 10, 'L/100 km'], [/Milli$/, 1000, '× PMSS'], [/Km$|KmPerYear$/, 1, 'km'], [/Kg$/, 1, 'kg'], [/^loadingMeters$|LengthM$/, 1, 'm'],
  [/Months$/, 1, 'mois'], [/^amortizationYears$/, 1, 'ans'], [/Days$/, 1, 'jours'], [/Hours$/, 1, 'heures'],
];
/** Valeur de l'API en clair : (tyreLifeKm, 2000000) -> « 2 000 000 km ». */
export function readable(field: string, value: number): string {
  const [, divisor, unit] = UNITS.find(([end]) => end.test(field)) ?? [null, 1, ''];
  return `${(value / divisor).toLocaleString('fr-FR')}${unit && `\u00a0${unit}`}`;
}
/** Nom d'un champ sans son article : « firstName » -> « Prénom » ; rien s'il n'est pas connu. */
export function fieldLabel(field: string): string | undefined {
  const label = FIELDS[field]?.replace(/^(Le champ |Les |Le |La |L’)/, '');
  return label && label[0].toUpperCase() + label.slice(1);
}
/** « lines.0.quantity » -> « Ligne 1 : la quantité ». */
function fieldName(path: string): string | undefined {
  const parts = path.split('.');
  const label = FIELDS[parts[parts.length - 1]];
  const row = parts.find((part) => /^\d+$/.test(part));
  return label && row ? `Ligne ${Number(row) + 1} : ${label[0].toLowerCase()}${label.slice(1)}` : label;
}

const BY_STATUS: Record<number, string> = {
  400: 'Une information saisie n’est pas valide. Vérifiez le formulaire, puis réessayez.',
  401: 'Votre session est terminée. Reconnectez-vous.',
  403: 'Votre rôle ne permet pas cette action. Adressez-vous à un administrateur.',
  404: 'Cet élément n’existe plus. Revenez à la liste, puis réessayez.',
  409: 'Cette action n’est plus possible : la situation a changé. Rafraîchissez la page.',
  413: 'Ce fichier est trop lourd : 10 Mo au maximum.',
  429: 'Trop d’essais à la suite. Attendez une minute, puis réessayez.',
};
const fallback = (status: number) =>
  status >= 500 || status === 0 ? 'Le service ne répond pas pour le moment. Réessayez dans un instant.' : (BY_STATUS[status] ?? BY_STATUS[400]);

/** Anglais ou jargon : à ne jamais montrer. */
const TECHNICAL = /\b(must|should|property|cannot|unauthorized|forbidden|not found|internal|unexpected|request|requests|exception|error|failed|undefined|null|json|uuid|resource|too large|token|timeout|E(?:CONN|HOST|TIMED|AI|NOT)\w+)\b|exception:/i;

function translate(message: string, status: number): string {
  if (/uuid is expected/.test(message)) return 'Cette adresse ne correspond à aucun élément. Revenez à la liste.';
  if (message === 'Cette valeur existe déjà') return 'Déjà utilisé : cette adresse e-mail, ce numéro ou cette immatriculation existe déjà. Changez la valeur, puis réessayez.';
  if (message === 'Opération impossible : élément lié') return 'Action impossible : cet élément est utilisé ailleurs.';
  // Champ ou adresse que l'API ne connaît pas : elle est plus ancienne que ce back-office
  if (/^property \S+ should not exist$|^Cannot (GET|POST|PUT|PATCH|DELETE) \//.test(message)) return 'Cette fonction n’est pas encore disponible sur le serveur. Prévenez votre administrateur.';
  const named = /^(?:each value in )?([A-Za-z][\w.]*) (must|should)\b(.*)$/.exec(message);
  if (named) {
    const label = fieldName(named[1]);
    if (!label) return fallback(status);
    const rule = named[3];
    const field = named[1].split('.').pop()!;
    const bound = /not be (greater|less) than (-?[\d.]+)$/.exec(rule);
    if (bound) return `${label} : ${readable(field, Number(bound[2]))} au ${bound[1] === 'greater' ? 'maximum' : 'minimum'}. Vérifiez la saisie.`;
    if (/shorter than or equal/.test(rule)) return `${label} : texte trop long. Raccourcissez-le.`;
    if (/not be empty|longer than or equal/.test(rule)) return `${label} : à compléter.`;
    return `${label} : à vérifier, la valeur n’est pas reconnue.`;
  }
  // « rentEndDate doit être une date au format AAAA-MM-JJ »
  const french = /^([a-z][\w.]*) doit /.exec(message);
  if (french) return `${fieldName(french[1]) ?? 'Une date'} : date à vérifier.`;
  // « fuelZone : numéros de département... » : la règle est en français, pas le nom du champ
  const prefixed = /^([a-z][\w.]*) : (.+)$/.exec(message);
  if (prefixed) {
    const label = fieldName(prefixed[1]) ?? 'Une information saisie';
    return /AAAA|JSON/.test(prefixed[2]) ? `${label} : à vérifier.` : `${label} : ${prefixed[2]}`;
  }
  return TECHNICAL.test(message) ? fallback(status) : message;
}

/** Phrase à afficher pour une réponse en erreur : ce qui s'est passé et quoi faire, jamais un nom de champ ni de l'anglais. */
export function humanMessage(status: number, message?: string | string[]): string {
  const raw = message === undefined ? [] : Array.isArray(message) ? message : [message];
  const texts = [...new Set(raw.map((text) => translate(String(text), status)))];
  return texts.length ? texts.join(' ') : fallback(status);
}
