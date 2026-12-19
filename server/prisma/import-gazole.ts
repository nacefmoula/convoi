// Historique des prix moyens du gazole, tiré de l'archive OFFICIELLE « Prix des carburants en France »
// (données ouvertes du ministère de l'Économie : https://donnees.roulez-eco.fr/opendata/annee/AAAA).
//
// Cette étape se fait HORS démonstration (l'archive pèse 35 Mo, 400 Mo décompressée, et le téléchargement est lent) :
// elle écrit `prisma/demo/gazole-officiel.json` (quelques dizaines de Ko, versionné), que `seed-cost.ts` charge ensuite
// sans réseau. À relancer avant une démonstration pour avoir les derniers jours :
//   curl -o /tmp/gazole.zip https://donnees.roulez-eco.fr/opendata/annee/2026
//   npm run gazole:archive -- /tmp/gazole.zip [--jours 90]
// (on peut aussi passer le fichier .xml déjà décompressé).
//
// Méthode, la même que le relevé du jour (`FuelSourceService`) : pour chaque jour, moyenne du prix du gazole des stations
// dont la dernière mise à jour date de 14 jours au plus. Zones : départements 38 + 69 (zone des paramètres) et France métropolitaine.
// Aucune donnée de l'entreprise n'est utilisée ni envoyée.
import { spawn } from 'node:child_process';
import { createReadStream, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const MAX_AGE_DAYS = 14;
const MIN_EUROS = 0.5;
const MAX_EUROS = 5;
const ZONE = '38,69';
const ZONE_DEPARTMENTS = new Set(['38', '69']);
const OUTPUT = join(__dirname, 'demo', 'gazole-officiel.json');

interface DayPrice { day: string; zone: string; priceTtcMc: number; stationCount: number }

/** Jours de décalage entre deux dates AAAA-MM-JJ. */
const gap = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const args = process.argv.slice(2);
  const daysIndex = args.indexOf('--jours');
  const days = daysIndex >= 0 ? Number(args[daysIndex + 1]) : 90;
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--jours');
  if (!file || !Number.isInteger(days) || days < 1 || days > 400) {
    console.error('Usage : npm run gazole:archive -- <archive.zip ou .xml> [--jours 90]');
    process.exit(1);
  }

  // Un .zip est lu à la volée par `unzip -p` (rien n'est décompressé sur le disque).
  let input: NodeJS.ReadableStream;
  if (file.endsWith('.zip')) {
    const child = spawn('unzip', ['-p', file], { stdio: ['ignore', 'pipe', 'inherit'] });
    input = child.stdout;
  } else input = createReadStream(file);

  // Par station : ses prix successifs du gazole [jour, euros], dans l'ordre du fichier (donc de date).
  const stations: { dept: string; prices: [string, number][] }[] = [];
  let current: (typeof stations)[number] | null = null;
  let last = '';
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (line.includes('<pdv ')) {
      const cp = /\scp="(\d{4,5})"/.exec(line)?.[1] ?? '';
      current = { dept: cp.padStart(5, '0').slice(0, 2), prices: [] };
      stations.push(current);
    } else if (current && line.includes('nom="Gazole"')) {
      const m = /maj="(\d{4}-\d{2}-\d{2})T[^"]*"\s+valeur="([\d.]+)"/.exec(line);
      if (m) {
        current.prices.push([m[1], Number(m[2])]);
        if (m[1] > last) last = m[1];
      }
    }
  }
  if (!last) throw new Error('Aucun prix du gazole trouvé : fichier inattendu ?');

  const result: DayPrice[] = [];
  for (let back = days - 1; back >= 0; back--) {
    const day = addDays(last, -back);
    const zone: number[] = [];
    const france: number[] = [];
    for (const s of stations) {
      // Prix en vigueur ce jour-là : la dernière mise à jour au plus tard ce jour-là, pas plus vieille que 14 jours
      let found: [string, number] | null = null;
      for (const p of s.prices) if (p[0] <= day) found = p;
      if (!found || gap(found[0], day) > MAX_AGE_DAYS || found[1] < MIN_EUROS || found[1] > MAX_EUROS) continue;
      if (Number(s.dept) < 96) france.push(found[1]); // France métropolitaine (les 97x sont l'outre-mer)
      if (ZONE_DEPARTMENTS.has(s.dept)) zone.push(found[1]);
    }
    for (const [name, list] of [[ZONE, zone], ['FR', france]] as [string, number[]][]) {
      if (!list.length) continue;
      const mean = list.reduce((sum, v) => sum + v, 0) / list.length;
      result.push({ day, zone: name, priceTtcMc: Math.round(mean * 100_000), stationCount: list.length });
    }
  }

  const first = result[0]?.day;
  writeFileSync(
    OUTPUT,
    JSON.stringify({ source: 'prix-carburants.gouv.fr (données ouvertes, archive annuelle)', from: first, to: last, prices: result }, null, 1) + '\n',
  );
  console.log(`${result.length} prix écrits dans ${OUTPUT} (du ${first} au ${last}, ${stations.length} stations lues).`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
