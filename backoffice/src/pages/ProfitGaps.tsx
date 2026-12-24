// Résultat de gestion : ce qui manque pour un résultat juste. L'API renvoie une phrase par mission ; on regroupe par cause,
// avec l'action qui la corrige, plutôt que de répéter la même phrase.
import { useQueries } from '@tanstack/react-query';
import { Alert, Button, Flex } from 'antd';
import { Link } from 'react-router';
import { api, useApi } from '../api';
import type { Overview, VehicleCostView } from '../cost/types';
import type { Profitability } from '../types';

interface Gap { reason: string; missions: string[]; idleDays: number }

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/** Regroupe « Mission X non chiffrée : cause » et « Camion Y à l'arrêt N j : non chiffré (cause) » par cause. */
function group(warnings: string[]): { gaps: Gap[]; others: string[] } {
  const gaps = new Map<string, Gap>();
  const others: string[] = [];
  const gap = (reason: string) => gaps.get(reason) ?? gaps.set(reason, { reason, missions: [], idleDays: 0 }).get(reason)!;
  for (const text of warnings) {
    const mission = /^Mission (\S+) non chiffrée : (.+)$/.exec(text);
    const idle = /^Camion \S+ à l'arrêt (\d+) j : non chiffré \((.+)\)$/.exec(text);
    if (mission) gap(mission[2]).missions.push(mission[1]);
    else if (idle) gap(idle[2]).idleDays += Number(idle[1]);
    else others.push(text);
  }
  return { gaps: [...gaps.values()], others };
}

/** « fiche coûts manquante : camion T-5102 » ou « contrat de location terminé le 19/12/2026 : camion T-5102 » -> l'élément concerné, et la fin du contrat. */
const sheetOf = (reason: string) => {
  const found = /^(?:fiche coûts manquante|contrat de location terminé le (\S+)) : (camion|remorque|conducteur) (.+)$/.exec(reason);
  return found && { kind: ({ camion: 'trucks', remorque: 'trailers', conducteur: 'drivers' } as const)[found[2] as 'camion'], name: found[3], endedOn: found[1] as string | undefined };
};

export default function ProfitGaps({ data }: { data: Profitability }) {
  const { gaps, others } = group(data.warnings);
  const sheets = gaps.map((g) => sheetOf(g.reason));
  const overview = useApi<Overview>('/cost/overview', { enabled: sheets.some((s) => s && s.kind !== 'trucks') });
  const idOf = (sheet: ReturnType<typeof sheetOf>) => {
    if (!sheet) return undefined;
    if (sheet.kind === 'trucks') return data.byTruck.find((t) => t.code === sheet.name)?.truckId ?? undefined;
    if (sheet.kind === 'trailers') return overview.data?.trailers?.find((t) => t.code === sheet.name)?.id;
    const words = (name: string) => name.toLowerCase().split(/\s+/).sort((a, b) => a.localeCompare(b, 'fr')).join(' ');
    return overview.data?.drivers?.find((d) => words(d.name) === words(sheet.name))?.id;
  };
  // Une fiche « manquante » peut exister mais ne plus compter : contrat de location terminé (une API plus ancienne ne le précise pas).
  const trucks = sheets.map((s) => (s?.kind === 'trucks' ? idOf(s) : undefined)).filter((id) => id !== undefined);
  const views = useQueries({ queries: trucks.map((id) => ({ queryKey: [`/cost/trucks/${id}`, {}], queryFn: () => api.get<VehicleCostView>(`/cost/trucks/${id}`) })) });
  const ended = (id?: string) => id !== undefined && views[trucks.indexOf(id)]?.data?.sheet?.active === false;

  if (!gaps.length && !others.length) return null;
  const missions = gaps.reduce((sum, g) => sum + g.missions.length, 0);
  return (
    <Alert
      type="warning" showIcon style={{ marginBottom: 16 }}
      title={missions ? `Résultat trop favorable : ${plural(missions, 'mission')} sans coût` : 'À compléter pour un résultat juste'}
      description={
        <>
          {missions > 0 && <p style={{ marginTop: 0 }}>Leur chiffre d’affaires est compté, mais pas ce qu’elles ont coûté.</p>}
          <ul className="gaps">
            {gaps.map((g, i) => {
              const sheet = sheets[i];
              const id = idOf(sheet);
              const closed = sheet?.endedOn !== undefined || ended(id);
              const who = sheet && `${{ trucks: 'Camion', trailers: 'Remorque', drivers: 'Conducteur' }[sheet.kind]} ${sheet.name}`;
              const what = [g.missions.length && plural(g.missions.length, 'mission'), g.idleDays && `${plural(g.idleDays, 'jour')} à l’arrêt`].filter(Boolean).join(' et ');
              return (
                <li key={g.reason}>
                  <Flex justify="space-between" align="center" gap="middle" wrap>
                    <div style={{ flex: 1, minWidth: 'min(260px, 100%)' }}>
                      <strong>{!who ? capital(g.reason) : sheet?.endedOn ? `${who} : missions après la fin de son contrat de location (${sheet.endedOn})` : closed ? `${who} : contrat de location terminé, sa fiche coûts ne compte plus` : `${who} : fiche coûts à remplir`}</strong>
                      <div>{what} sans coût{g.missions.length > 0 && ` : ${g.missions.slice(0, 4).join(', ')}${g.missions.length > 4 ? `… (+${g.missions.length - 4})` : ''}`}</div>
                    </div>
                    {sheet && id && (
                      <Link to={`/prix-de-revient?${new URLSearchParams({ onglet: 'fiches', fiche: `${sheet.kind}|${id}|${who}` })}`}>
                        <Button>{closed ? 'Voir la fiche' : 'Remplir la fiche'}</Button>
                      </Link>
                    )}
                    {!sheet && /paramètres|gazole/.test(g.reason) && <Link to="/parametres?onglet=prix-de-revient"><Button>Ouvrir les paramètres</Button></Link>}
                  </Flex>
                </li>
              );
            })}
            {others.map((text) => <li key={text}>{text.replace('note(s)', /^1 /.test(text) ? 'note' : 'notes')}</li>)}
          </ul>
        </>
      }
    />
  );
}
