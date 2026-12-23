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

const lost = (): never => {
  throw new ApiError(0, 'Connexion impossible. Vérifiez votre accès à Internet, puis réessayez.');
};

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
