import { Button } from 'antd';
import dayjs from 'dayjs';
import { Pencil, Plus, Star } from 'lucide-react';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { LineChart } from '../cost/charts';
import { BLUE } from '../tokens';
import { RATING_CRITERIA, RATING_CRITERION, RATING_SHORT } from '../labels';
import { hasOldCoefficients, monthName, score } from '../rating';
import type { Rating, RatingHistory as History } from '../types';
import FigureTile from './FigureTile';
import RatingFormModal from './RatingForm';
import { DataTable, Loaded, RowActions, Section, useConfirm } from './ui';
import { driverName } from '../format';

type Row = { id: string; month: string; rating: Rating | null };

/** Notes d'un conducteur sur 12 mois : courbe de la note globale, puis le détail mois par mois. Réservé à la RH et à l'administrateur. */
export default function RatingHistory({ driverId }: { driverId: string }) {
  const query = useApi<History>(`/ratings/drivers/${driverId}`, { params: { months: 12 } });
  return <Loaded query={query}>{(history) => <Content history={history} />}</Loaded>;
}

function Content({ history }: { history: History }) {
  const { run } = useAction();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<string | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const name = driverName(history.driver);
  const rated = history.series.filter((s) => s.rating);
  const last = rated[rated.length - 1]?.rating ?? null;
  const rows: Row[] = [...history.series].reverse().map((s) => ({ id: s.month, ...s }));
  const edited = history.series.find((s) => s.month === editing)?.rating ?? null;

  return (
    <>
      <div className="figures">
        <FigureTile icon={<Star />} tone="blue" title="Moyenne sur 12 mois" value={history.average === null ? '-' : `${score(history.average)} / 10`} note={`${rated.length} mois noté${rated.length > 1 ? 's' : ''} sur 12`} />
        <FigureTile icon={<Star />} tone="blue" title="Dernière note" value={last ? `${score(last.globalScore)} / 10` : '-'} note={last ? monthName(last.month) : 'Aucune note'} />
      </div>
      <Section title="Note globale, 12 derniers mois" extra={<Button type="primary" icon={<Plus />} onClick={() => setEditing(history.series[history.series.length - 1].month)}>Noter ce mois-ci</Button>}>
        {rated.length === 0
          ? <p className="muted" style={{ margin: 0 }}>Aucune note pour l'instant : la courbe apparaît dès la première note.</p>
          : (
            <LineChart name={`Note globale mensuelle de ${name}`} days={history.series.map((s) => `${s.month}-01`)} active={active} onActive={setActive} height={220}
              yDomain={[0, 10]} yFormat={(v) => String(v)} dots xLabel={(iso, withYear) => dayjs(iso).format(withYear ? 'MMM YY' : 'MMM')} tipTitle={(iso) => monthName(iso.slice(0, 7))}
              series={[{ key: 'note', label: 'note globale sur 10', color: BLUE, values: history.series.map((s) => s.rating?.globalScore ?? null), format: (v) => score(v) }]}
              extra={(i) => {
                const by = history.series[i].rating?.ratedBy;
                return by && <div className="muted">Noté par {by.firstName} {by.lastName}</div>;
              }} />
          )}
      </Section>
      <Section title="Détail par mois">
        <DataTable<Row>
          items={rows}
          emptyIcon={Star}
          empty="Aucune note."
          columns={[
            { title: 'Mois', width: 150, render: (_, r) => <strong style={{ textTransform: 'capitalize' }}>{monthName(r.month)}</strong> },
            { title: 'Note globale', render: (_, r) => (r.rating
              ? <strong>{score(r.rating.globalScore)} / 10{hasOldCoefficients(r.rating, history.coefficients) && <span className="muted" title="Calculée avec les coefficients de sa saisie, différents des coefficients actuels"> (anciens coef.)</span>}</strong>
              : <span className="muted">Pas noté</span>) },
            ...RATING_CRITERIA.map((criterion) => ({
              title: RATING_SHORT[criterion],
              width: 92,
              render: (_: unknown, r: Row) => {
                const s = r.rating?.scores.find((x) => x.criterion === criterion);
                return s ? <span className="tabular" title={s.comment ?? undefined}>{score(s.score)}{s.comment ? ' *' : ''}</span> : <span className="muted">-</span>;
              },
            })),
            {
              title: '',
              align: 'right' as const,
              render: (_: unknown, r: Row) => (r.rating
                ? (
                  <RowActions menu={[{
                    key: 'delete', label: 'Effacer la note', danger: true,
                    onClick: () => confirm(`Effacer la note de ${monthName(r.month)} ?`, "À utiliser pour une note saisie par erreur. Elle reste lisible dans le journal d'audit.",
                      () => run(() => api.delete(`/ratings/drivers/${history.driver.id}/${r.month}`), 'Note effacée'), true),
                  }]}>
                    <Button size="small" icon={<Pencil />} onClick={() => setEditing(r.month)}>Corriger</Button>
                  </RowActions>
                )
                : <Button size="small" type="primary" icon={<Plus />} onClick={() => setEditing(r.month)}>Noter</Button>),
            },
          ]}
        />
        <p className="muted" style={{ marginBottom: 0 }}>Coefficients en vigueur : {RATING_CRITERIA.map((c) => `${RATING_CRITERION[c].toLowerCase()} ${history.coefficients[c as keyof typeof history.coefficients].toLocaleString('fr-FR')}`).join(', ')}. Une note garde les coefficients de sa saisie, même corrigée (« Corriger » propose de la recalculer). * remarque en survol.</p>
      </Section>
      <RatingFormModal driverId={history.driver.id} driverName={name} month={editing} rating={edited} coefficients={history.coefficients} onClose={() => setEditing(null)} />
          </>
  );
}
