/**
 * Clé de contrôle d'un SIRET (formule de Luhn) : repère un chiffre mal recopié. La Poste fait exception : la somme de ses chiffres
 * est un multiple de 5. Sert à prévenir, jamais à bloquer.
 */
export function validSiret(typed: string): boolean {
  const digits = [...typed.replace(/\s/g, '')].map(Number);
  if (digits.length !== 14 || digits.some(Number.isNaN)) return false;
  const total = digits.reduce((sum, digit, i) => sum + (i % 2 ? digit : digit > 4 ? digit * 2 - 9 : digit * 2), 0);
  return total % 10 === 0 || (digits.slice(0, 9).join('') === '356000000' && digits.reduce((sum, digit) => sum + digit, 0) % 5 === 0);
}
