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
  amount: 'Le montant', vatAmount: 'La TVA', quantity: 'La quantité', unitPrice: 'Le prix unitaire', unitPriceHt: 'Le prix unitaire', designation: 'La désignation', vatRate: 'Le taux de TVA', lines: 'Les lignes',
  reason: 'Le motif', comment: 'Le commentaire', body: 'Le message', subject: 'L’objet', label: 'Le nom', description: 'La description', status: 'Le statut', type: 'Le type',
  plannedKm: 'Les km prévus', plannedDays: 'Les jours prévus', plannedTollsCents: 'Les péages prévus', actualKm: 'Les km réels', actualDays: 'Les jours réels', actualTollsCents: 'Les péages réels',
};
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
const TECHNICAL = /\b(must|should|property|cannot|unauthorized|forbidden|not found|internal|unexpected|request|requests|exception|error|failed|undefined|null|json|uuid|resource|too large|token)\b|exception:/i;

function translate(message: string, status: number): string {
  // Champ ou adresse que l'API ne connaît pas : elle est plus ancienne que ce back-office
  if (/^property \S+ should not exist$|^Cannot (GET|POST|PUT|PATCH|DELETE) \//.test(message)) return 'Cette fonction n’est pas encore disponible sur le serveur. Prévenez votre administrateur.';
  const named = /^(?:each value in )?([A-Za-z][\w.]*) (must|should)\b(.*)$/.exec(message);
  if (named) {
    const label = fieldName(named[1]);
    if (!label) return fallback(status);
    const rule = named[3];
    if (/not be greater than/.test(rule)) return `${label} : valeur trop élevée. Vérifiez la saisie.`;
    if (/shorter than or equal/.test(rule)) return `${label} : texte trop long. Raccourcissez-le.`;
    if (/not be less than/.test(rule)) return `${label} : valeur trop petite. Vérifiez la saisie.`;
    if (/not be empty|longer than or equal/.test(rule)) return `${label} : à compléter.`;
    return `${label} : à vérifier, la valeur n’est pas reconnue.`;
  }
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
