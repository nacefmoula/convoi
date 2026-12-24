// Valeurs d'un formulaire, telles que l'API les attend.

/** Champs texte laissés vides : `null` pour l'API. */
export const emptyToNull = <T extends object>(values: T): T =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === '' ? null : value])) as T;

/**
 * Seulement ce qui a changé dans le formulaire : une valeur modifiée ailleurs entre-temps (kilométrage relevé par un conducteur, statut)
 * n'est pas remplacée par celle, plus ancienne, qui était affichée.
 */
export function changed<T extends object>(before: object, values: T): Partial<T> {
  const text = (value: unknown) => (value === undefined || value === '' ? 'null' : JSON.stringify(value));
  return Object.fromEntries(Object.entries(values)
    .filter(([key, value]) => text(value) !== text((before as Record<string, unknown>)[key]))
    .map(([key, value]) => [key, value === undefined || value === '' ? null : value])) as Partial<T>;
}
