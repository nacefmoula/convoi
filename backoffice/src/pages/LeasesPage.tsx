import { Drawer, Flex } from 'antd';
import { CalendarClock, Container, Euro, FileSignature, KeyRound, Truck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useApi } from '../api';
import { leaseLink } from '../alerts';
import { useCan, useUser } from '../auth';
import LeasePanel from '../components/LeasePanel';
import LeaseProgress from '../components/LeaseProgress';
import { useFilters } from '../components/filters';
import { Chips, DataTable, IconBadge, ObjectCell, PageHeader, rowLink, StatusTag } from '../components/ui';
import { eur } from '../cost/format';
import { day } from '../format';
import { LEASE_OUTCOME, LEASE_STATUS } from '../labels';
import type { Tone } from '../tokens';
import type { Lease, LeaseSummary } from '../types';

type View = 'running' | 'ending' | 'ended' | 'closed' | 'all';
const VIEWS: { value: View; label: string }[] = [
  { value: 'running', label: 'En cours' },
  { value: 'ending', label: 'Fin dans 90 jours' },
  { value: 'ended', label: 'Échus' },
  { value: 'closed', label: 'Terminés' },
  { value: 'all', label: 'Tous' },
];
const EMPTY: Record<View, string> = {
  running: "Aucun contrat en cours. Déclarez-le depuis l'onglet « LLD / LOA » de la fiche du camion ou de la remorque.",
  ending: 'Aucun contrat ne se termine dans les 90 jours.',
  ended: 'Aucun contrat échu.',
  closed: "Aucun contrat terminé. Un contrat se termine depuis l'onglet « LLD / LOA » de la fiche du véhicule (« Terminer le contrat »).",
  all: "Aucun contrat. Déclarez-le depuis l'onglet « LLD / LOA » de la fiche du camion ou de la remorque.",
};

const inDays = (days: number) => (days === 0 ? "aujourd'hui" : days < 0 ? `il y a ${-days} j` : `dans ${days} j`);

/**
 * LLD / LOA (W17) : tous les contrats de location, avec leurs échéances. Le parc et l'administrateur les modifient depuis la fiche du véhicule ;
 * la comptabilité les consulte ici, en lecture seule.
 */
export default function LeasesPage() {
  const filters = useFilters<{ view: View }>('lld-loa', { view: 'running' });
  const { view } = filters.values;
  const query = useApi<{ summary: LeaseSummary; items: Lease[] }>('/leases', { params: { view }, every: 60 });
  const summary = useApi<{ summary: LeaseSummary }>('/leases', { params: { view: 'running' }, every: 60 }).data?.summary;
  const navigate = useNavigate();
  const { role } = useUser();
  const parc = useCan('PARC');
  const vehicleLink = (l: Pick<Lease, 'kind' | 'vehicleId'>) => leaseLink(l.kind, l.vehicleId, role);
  // Lecture seule : le contrat s'ouvre dans un volet, l'adresse (?contrat=camion:id) le garde ouvert
  const [search, setSearch] = useSearchParams();
  const [shownKind, shownId] = (search.get('contrat') ?? '').split(':');
  const shown = (shownKind === 'truck' || shownKind === 'trailer') && shownId ? { kind: shownKind, id: shownId } : null;

  return (
    <>
      <PageHeader title="LLD / LOA" subtitle="Contrats de location des camions et remorques. Le loyer est celui de la fiche coûts : il alimente le prix de revient." />
      <div className="figures">
        <Tile icon={<FileSignature />} tone="blue" title="Contrats en cours" value={summary?.count} note={summary ? (summary.endingSoon ? `dont ${summary.endingSoon} se terminant sous 90 jours` : 'Aucune fin proche') : undefined} />
        <Tile icon={<Euro />} tone="blue" title="Loyers mensuels HT" value={summary && eur(summary.monthlyRentCents)} note="Total des contrats en cours" />
        <Tile
          icon={<CalendarClock />}
          tone={summary?.next && summary.next.daysLeft <= 30 ? 'red' : summary?.next && summary.next.daysLeft <= 90 ? 'gold' : 'blue'}
          title="Prochaine échéance"
          value={summary ? (summary.next ? day(summary.next.endDate) : 'Aucune') : undefined}
          note={summary?.next && <Link to={vehicleLink(summary.next)}>{summary.next.code}, {inDays(summary.next.daysLeft)}</Link>}
        />
      </div>
      <DataTable<Lease>
        query={query}
        items={query.data?.items}
        filters={filters}
        emptyIcon={KeyRound}
        empty={EMPTY[view]}
        onRow={rowLink((l) => void navigate(vehicleLink(l)))}
        toolbar={<Chips<View> value={view} onChange={(value) => filters.set({ view: value })} options={VIEWS} />}
        columns={[
          { title: 'Véhicule', render: (_, l) => <ObjectCell icon={l.kind === 'truck' ? Truck : Container} title={l.code} detail={l.plate} /> },
          { title: 'Contrat', render: (_, l) => <ObjectCell title={<>{l.holding}{l.lessor && ` - ${l.lessor}`}</>} detail={l.contractNumber} /> },
          { title: 'Loyer mensuel HT', align: 'right', render: (_, l) => <strong className="tabular">{eur(l.monthlyRentCents)}</strong> },
          {
            title: 'Fin du contrat',
            render: (_, l) => (
              <Flex vertical gap={4} align="start">
                <span className="tabular">{day(l.endDate)}</span>
                <StatusTag labels={LEASE_STATUS} value={l.status}>
                  {l.status === 'ACTIVE' || l.status === 'ENDING' ? `${LEASE_STATUS[l.status].text}, J-${l.daysLeft}` : undefined}
                </StatusTag>
                {l.status === 'CLOSED' && <span className="muted">{LEASE_OUTCOME[l.outcome ?? '']}, le {day(l.closedOn)}</span>}
              </Flex>
            ),
          },
          { title: 'Durée écoulée', render: (_, l) => (l.status !== 'CLOSED' && l.monthsElapsed !== null && l.durationMonths ? <LeaseProgress compact label="Durée écoulée" value={l.monthsElapsed} max={l.durationMonths} unit="mois" /> : '-') },
          {
            title: 'Kilométrage',
            render: (_, l) => {
              if (l.status === 'CLOSED') return '-';
              if (l.drivenKm === null || !l.contractKm) return l.kind === 'truck' ? <span className="muted">À renseigner</span> : '-';
              const pace = l.monthsElapsed !== null && l.durationMonths ? l.monthsElapsed / l.durationMonths : undefined;
              return <LeaseProgress compact label="Kilomètres parcourus" value={l.drivenKm} max={l.contractKm} unit="km" pace={pace} />;
            },
          },
        ]}
      />
      <Drawer title={shown ? 'Contrat de location' : undefined} size={720} open={!!shown && !parc} onClose={() => setSearch({}, { replace: true })}>
        {shown && !parc && <LeasePanel kind={shown.kind === 'truck' ? 'trucks' : 'trailers'} id={shown.id} canEdit={false} />}
      </Drawer>
    </>
  );
}

function Tile({ icon, tone, title, value, note }: { icon: ReactNode; tone: Tone; title: string; value?: ReactNode; note?: ReactNode }) {
  return (
    <div className="figure" style={{ cursor: 'default' }}>
      <IconBadge tone={tone}>{icon}</IconBadge>
      <span>
        <span className="figure-title">{title}</span>
        <span className="figure-value">{value ?? '-'}</span>
        <span className="muted">{note}</span>
      </span>
    </div>
  );
}
