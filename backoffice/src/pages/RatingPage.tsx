import { Button, DatePicker, Flex } from 'antd';
import dayjs from 'dayjs';
import { ChevronLeft, ChevronRight, Star, TrendingDown, TrendingUp, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApi } from '../api';
import { PersonCell } from '../components/DriverCells';
import FigureTile from '../components/FigureTile';
import { useFilters } from '../components/filters';
import RatingFormModal from '../components/RatingForm';
import { Chips, DataTable, PageHeader, StatusTag } from '../components/ui';
import { driverName } from '../format';
import { currentMonth, monthName, score, shiftMonth } from '../rating';
import type { RatingMonth } from '../types';

type View = 'ALL' | 'TO_RATE' | 'RATED';
const VIEWS: { value: View; label: string }[] = [
  { value: 'ALL', label: 'Tous' },
  { value: 'TO_RATE', label: 'À noter' },
  { value: 'RATED', label: 'Notés' },
];
type Row = RatingMonth['items'][number] & { id: string };

/**
 * Notation (W21) : les conducteurs d'un mois, leur note globale et son évolution. Un clic sur « Noter » ouvre les six critères.
 * Réservé à la RH et à l'administrateur ; le conducteur ne voit jamais ses notes.
 */
export default function RatingPage() {
  const [search, setSearch] = useSearchParams(); // le mois affiché est dans l'adresse
  const month = search.get('mois') && /^\d{4}-\d{2}$/.test(search.get('mois')!) ? search.get('mois')! : currentMonth();
  const filters = useFilters<{ view: View }>('notation', { view: 'ALL' });
  const { view } = filters.values;
  const query = useApi<RatingMonth>(`/ratings/month/${month}`, { every: 60 });
  const [editing, setEditing] = useState<Row | null>(null);
  const go = (next: string) => setSearch(next === currentMonth() ? {} : { mois: next }, { replace: true });
  const isCurrent = month === currentMonth();
  const data = query.data;
  const items = data?.items.filter((i) => view === 'ALL' || (view === 'RATED') === !!i.rating).map((i) => ({ ...i, id: i.driver.id }));

  return (
    <>
      <PageHeader title="Notation" subtitle="Six critères notés sur 10 chaque mois. Réservé à la RH et à l'administrateur : le conducteur ne voit jamais ses notes.">
        <Flex gap={4} align="center">
          <Button icon={<ChevronLeft />} aria-label="Mois précédent" onClick={() => go(shiftMonth(month, -1))} />
          <DatePicker picker="month" allowClear={false} value={dayjs(`${month}-01`)} format="MMMM YYYY" style={{ width: 170 }}
            maxDate={dayjs()} onChange={(date) => date && go(date.format('YYYY-MM'))} />
          <Button icon={<ChevronRight />} aria-label="Mois suivant" disabled={isCurrent} onClick={() => go(shiftMonth(month, 1))} />
        </Flex>
      </PageHeader>
      <div className="figures">
        <FigureTile icon={<Users />} tone="blue" title="Conducteurs notés" value={data ? `${data.summary.rated} / ${data.summary.drivers}` : undefined} note={monthName(month)} />
        <FigureTile icon={<Star />} tone="blue" title="Moyenne du mois" value={data?.summary.average == null ? '-' : `${score(data.summary.average)} / 10`} note="Conducteurs notés" />
        <FigureTile icon={<Star />} tone={data && data.summary.rated < data.summary.drivers ? 'gold' : 'blue'} title="À noter" value={data ? data.summary.drivers - data.summary.rated : undefined} note={data && data.summary.rated === data.summary.drivers ? 'Tout est noté' : 'Sans note ce mois-ci'} />
      </div>
      <DataTable<Row>
        query={query}
        items={items}
        filters={filters}
        emptyIcon={Star}
        empty={view === 'TO_RATE' ? 'Tous les conducteurs sont notés ce mois-ci.' : 'Aucun conducteur.'}
        toolbar={<Chips<View> value={view} onChange={(value) => filters.set({ view: value })} options={VIEWS} />}
        columns={[
          { title: 'Conducteur', render: (_, r) => <Link to={`/conducteurs/${r.driver.id}?onglet=notation`}><PersonCell person={r.driver.user} /></Link> },
          { title: 'Note du mois', render: (_, r) => (r.rating ? <strong style={{ fontSize: 16 }}>{score(r.rating.globalScore)} <span className="muted">/ 10</span></strong> : <StatusTag tone="gold">À noter</StatusTag>) },
          {
            title: 'Évolution',
            render: (_, r) => {
              if (!r.rating) return r.previous === null ? null : <span className="muted">Le mois d'avant : {score(r.previous)}</span>;
              if (r.previous === null) return <span className="muted">Pas de note le mois d'avant</span>;
              const delta = Math.round((r.rating.globalScore - r.previous) * 10) / 10;
              if (delta === 0) return <span className="muted">Stable ({score(r.previous)} le mois d'avant)</span>;
              return (
                <Flex vertical gap={2} align="start">
                  <StatusTag tone={delta > 0 ? 'green' : 'gold'} icon={delta > 0 ? TrendingUp : TrendingDown}>{delta > 0 ? '+' : '-'}{score(Math.abs(delta))}</StatusTag>
                  <span className="muted">{score(r.previous)} le mois d'avant</span>
                </Flex>
              );
            },
          },
          { title: 'Saisie', render: (_, r) => (r.rating?.ratedBy ? <span className="muted">{r.rating.ratedBy.firstName} {r.rating.ratedBy.lastName}</span> : null) },
          {
            title: '',
            align: 'right',
            render: (_, r) => <Button size="small" type={r.rating ? 'default' : 'primary'} onClick={() => setEditing(r)}>{r.rating ? 'Corriger' : 'Noter'}</Button>,
          },
        ]}
      />
      <RatingFormModal
        driverId={editing?.driver.id ?? ''}
        driverName={editing ? driverName(editing.driver) : ''}
        month={editing ? month : null}
        rating={editing?.rating}
        coefficients={data?.coefficients ?? { PONCTUALITE: 1, CONDUITE_ECO: 1, TEMPS_TRAVAIL: 1, TEMPS_CONDUITE: 1, COMMUNICATION_CLIENT: 1, RELATION_ENTREPRISE: 1 }}
        onClose={() => setEditing(null)}
      />
    </>
  );
}
