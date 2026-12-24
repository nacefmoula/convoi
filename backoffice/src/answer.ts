/** Lecture des réponses du serveur : une coupure, même au milieu d'une réponse, donne une phrase en clair et jamais le message anglais du navigateur. */

export class ApiError extends Error {
  readonly status: number;
  /** Corps de la réponse, pour les erreurs détaillées. */
  readonly body?: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** Phrase à montrer pour une erreur : celle de l'API ; sinon (défaut du logiciel, refus du navigateur) une phrase générale. Le texte anglais ne va que dans la console. */
export function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  console.error(error);
  return 'Une erreur inattendue est survenue. Rechargez la page, puis réessayez.';
}

/** Code d'une réponse refusée (« CHARGE_DUPLICATE »…), quand l'API en donne un : l'écran peut alors proposer une suite. */
export const errorCode = (error: unknown): string | undefined =>
  error instanceof ApiError ? (error.body as { code?: string } | null | undefined)?.code : undefined;

const lost = (): never => {
  throw new ApiError(0, 'Connexion impossible. Vérifiez votre accès à Internet, puis réessayez.');
};

/** Le navigateur se savait hors ligne avant l'envoi : là, on est sûr que rien n'est parti. */
export const NOT_SENT = 'Pas de connexion à Internet : rien n’a été envoyé. Réessayez dès qu’elle revient.';

/**
 * Écriture dont la réponse n'est pas arrivée : elle a pu être faite. On le dit, plutôt que « réessayez » : un second envoi doublerait l'enregistrement.
 * Rien pour les autres erreurs.
 */
export const lostWrite = (error: unknown): string | undefined =>
  error instanceof ApiError && error.status === 0 && errorCode(error) !== 'NOT_SENT'
    ? 'Connexion interrompue avant la réponse du serveur : l’enregistrement est peut-être fait. Vérifiez à l’écran avant de recommencer.'
    : undefined;

/** Demande au serveur ; injoignable ou interrompue : `ApiError` de statut 0. */
export const reach = (url: string, init: RequestInit): Promise<Response> => fetch(url, init).catch(lost);

/** Fichier reçu en entier. */
export const readBlob = (response: Response): Promise<Blob> => response.blob().catch(lost);

/** Réponse JSON reçue en entier (vide : `undefined`). */
export async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text().catch(lost);
  try {
    return (text ? JSON.parse(text) : undefined) as T;
  } catch {
    throw new ApiError(0, 'La réponse du serveur est incomplète. Réessayez dans un instant.');
  }
}
