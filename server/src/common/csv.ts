/** Cellule CSV : guillemets doublés, et pas de formule (=, +, -, @) interprétée par le tableur. Un nombre négatif reste un nombre. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) && !/^-\d+(,\d+)?$/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Fichier CSV qui s'ouvre bien dans un tableur français : séparateur « ; », UTF-8 avec BOM. */
export const csvFile = (lines: string[][]) => `\ufeff${lines.map((line) => line.map(csvCell).join(';')).join('\r\n')}\r\n`;

/** Montant en centimes entiers vers « 1234,56 » (nombre lisible par le tableur). */
export const csvCents = (cents: number) => `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)},${String(Math.abs(cents) % 100).padStart(2, '0')}`;
