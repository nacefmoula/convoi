/**
 * Clé de comparaison d'un texte saisi à la main : sans accents, majuscules, espaces ni ponctuation.
 * « Garage Müller, SAS » et « garage muller sas » se reconnaissent, comme « LV-1 » et « lv 1 ».
 */
export const textKey = (text: string | null | undefined) => (text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Adresse d'un service sans barre finale : « https://exemple.fr/ » et « https://exemple.fr » se complètent de la même façon. */
export function baseUrl(url: string): string {
  let end = url.length;
  while (url[end - 1] === '/') end--;
  return url.slice(0, end);
}
