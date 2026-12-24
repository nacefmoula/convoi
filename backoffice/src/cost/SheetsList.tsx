import { TERMS } from './terms';
import { Button } from 'antd';
import { Container, Truck, UserRound } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { api, useAction, useApi } from '../api';
import { DataTable, Loaded, ObjectCell, RowActions, Section, SidePanel, StatusTag } from '../components/ui';
import DriverCostPanel from './DriverCostPanel';
import { Disclaimer, NoSettings } from './Disclaimer';
import { eur, perKm } from './format';
import { ToVerifyBadge } from './ToVerify';
import VehicleCostPanel from './VehicleCostPanel';
import type { DriverRow, Overview, VehicleRow } from './types';

type Opened = { kind: 'trucks' | 'trailers' | 'drivers'; id: string; title: string } | null;

/** Fiches coûts de tout le parc et de tous les conducteurs : l'accès de la comptabilité, qui n'a pas les fiches Parc et RH. */
export default function SheetsList() {
  const query = useApi<Overview>('/cost/overview');
  const [search, setSearch] = useSearchParams(); // la fiche ouverte est dans l'adresse : on peut y arriver depuis une autre page
  const [kind, id, title] = search.get('fiche')?.split('|') ?? [];
  const opened = kind && id ? ({ kind, id, title: title ?? 'Fiche coûts' } as Opened) : null;
  const setOpened = (next: Opened) => setSearch((current) => {
    const params = new URLSearchParams(current);
    if (next) params.set('fiche', `${next.kind}|${next.id}|${next.title}`); else params.delete('fiche');
    return params;
  }, { replace: true });
  return (
    <>
      <Disclaimer />
      <Loaded query={query}>
        {(data) => !data.configured ? <NoSettings /> : (
          <>
            <Vehicles kind="trucks" title="Camions" icon={Truck} rows={data.trucks ?? []} onOpen={(r) => setOpened({ kind: 'trucks', id: r.id, title: `Camion ${r.code}` })} truck />
            <Vehicles kind="trailers" title="Remorques" icon={Container} rows={data.trailers ?? []} onOpen={(r) => setOpened({ kind: 'trailers', id: r.id, title: `Remorque ${r.code}` })} />
            <Section title="Conducteurs">
              <DataTable<DriverRow>
                items={data.drivers ?? []} empty="Aucun conducteur actif."
                columns={[
                  { title: 'Conducteur', render: (_, d) => <ObjectCell icon={UserRound} title={d.name} /> },
                  { title: 'Coût employeur par an', align: 'right', render: (_, d) => eur(d.employerCostAnnualCents) },
                  { title: 'Par jour', align: 'right', render: (_, d) => eur(d.costPerDayCents) },
                  { title: '', render: (_, d) => !d.hasSheet ? <StatusTag tone="gold">Fiche à compléter</StatusTag> : d.reductionsMissing ? <StatusTag tone="gold">Réduction à saisir</StatusTag> : null },
                  { title: '', render: (_, d) => <RowActions><Button size="small" onClick={() => setOpened({ kind: 'drivers', id: d.id, title: `Coût employeur : ${d.name}` })}>{d.hasSheet ? 'Ouvrir' : 'Compléter'}</Button></RowActions> },
                ]}
              />
            </Section>
          </>
        )}
      </Loaded>
      <SidePanel title={opened?.title} size="min(1250px, 96vw)" open={opened !== null} onClose={() => setOpened(null)} destroyOnHidden>
        {opened?.kind === 'drivers' ? <DriverCostPanel id={opened.id} /> : opened && <VehicleCostPanel kind={opened.kind} id={opened.id} />}
      </SidePanel>
    </>
  );
}

function Vehicles({ kind, title, rows, onOpen, truck, icon }: { kind: 'trucks' | 'trailers'; title: string; rows: VehicleRow[]; onOpen: (row: VehicleRow) => void; truck?: boolean; icon: typeof Truck }) {
  const { run } = useAction();
  return (
    <Section title={title}>
      <DataTable<VehicleRow>
        items={rows} empty="Aucun véhicule."
        columns={[
          { title: 'Véhicule', render: (_, v) => <ObjectCell icon={icon} title={v.code} detail={`${v.plate} · ${v.label}`} /> },
          ...(truck ? [{ title: TERMS.ck, align: 'right' as const, render: (_: unknown, v: VehicleRow) => (v.ck ? perKm(v.ck.totalMc) : '-') }] : []),
          { title: 'CJ par jour', align: 'right', render: (_, v) => (v.cj ? eur(v.cj.perDayCents) : '-') },
          { title: '', render: (_, v) => !v.hasSheet ? <StatusTag tone="gold">Fiche à compléter</StatusTag> : v.toVerify ? <ToVerifyBadge what={`la fiche de ${v.code}`} onValidate={() => run(() => api.put(`/cost/${kind}/${v.id}`, { toVerify: false }), 'Fiche marquée comme vérifiée')} /> : null },
          { title: '', render: (_, v) => <RowActions><Button size="small" onClick={() => onOpen(v)}>{v.hasSheet ? 'Ouvrir' : 'Compléter'}</Button></RowActions> },
        ]}
      />
    </Section>
  );
}
