// Arithmétique entière du moteur de prix de revient : jamais de flottant pour l'argent.
//
// Unités :
//  - argent : centimes entiers ;
//  - taux : millionièmes (13 % = 130 000, « ppm ») ;
//  - coût au km et prix au litre : « Mc », millièmes de centime (1 € = 100 000 Mc), pour ne rien
//    perdre sur un coût au km. Un montant en centimes = Mc / 1000, arrondi une seule fois à la fin.

export const PPM = 1_000_000;
/** Un centime vaut 1 000 Mc. */
export const MC_PER_CENT = 1_000;

/** a x b / d, arrondi à l'entier le plus proche (0,5 vers le haut en valeur absolue). Calcul exact (BigInt). */
export function mulDiv(a: number, b: number, d: number): number {
  if (!Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(d) || d === 0) {
    throw new RangeError(`mulDiv attend des entiers et un diviseur non nul (reçu ${a}, ${b}, ${d})`);
  }
  let num = BigInt(a) * BigInt(b);
  let den = BigInt(d);
  if (den < 0n) [num, den] = [-num, -den];
  const negative = num < 0n;
  if (negative) num = -num;
  const quotient = (2n * num + den) / (2n * den); // arrondi au plus proche, demi vers le haut
  return Number(negative ? -quotient : quotient);
}

/** Part d'un montant : cents x taux (millionièmes), arrondie au centime. */
export const mulPpm = (cents: number, ratePpm: number) => mulDiv(cents, ratePpm, PPM);

/** Un taux est un entier entre 0 et 1 000 000. */
export function assertRate(ratePpm: number, name: string): void {
  if (!Number.isInteger(ratePpm) || ratePpm < 0 || ratePpm > PPM) throw new RangeError(`${name} : taux invalide (${ratePpm})`);
}

export function assertCents(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} : montant en centimes entiers positif attendu (${value})`);
}
