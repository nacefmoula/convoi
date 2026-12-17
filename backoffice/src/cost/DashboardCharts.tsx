// Tableau de bord « Prix de revient » : répartition du prix de revient et courbe du gazole.
import { App, Button, Flex, Segmented } from 'antd';
import dayjs from 'dayjs';
import { Fuel as FuelIcon, RefreshCw, Truck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api, useAction } from '../api';
import { DataTable, EmptyState, ObjectCell, Section, StatusTag } from '../components/ui';
import { CHART } from '../tokens';
import { Legend, LineChart, SegmentedBar, Swatch, type BarPart } from './charts';
import { eur, perKm, perLitre } from './format';
import { TERMS } from './terms';
import type { Breakdown, DashboardTruck, FuelRefreshResult, FuelSeriesPoint, Overview } from './types';

type Dashboard = NonNullable<Overview['dashboard']>;

// ---------- Répartition du prix de revient ----------
const POSTES: { key: keyof Breakdown; label: string; color: string; hint: string }[] = [
  { key: 'fuelCents', label: 'Carburant', color: CHART.fuel, hint: 'litres au km × prix net du litre' },
  { key: 'driverCents', label: 'Conducteur', color: CHART.driver, hint: 'coût employeur moyen par jour' },
  { key: 'vehicleCents', label: 'Véhicule', color: CHART.vehicle, hint: 'tracteur et remorque : loyer, assurance, taxes, pneus, entretien' },
  { key: 'structureCents', label: 'Structure', color: CHART.structure, hint: 'frais de structure répartis par camion' },
  { key: 'tollsCents', label: 'Péages', color: CHART.tolls, hint: 'moyenne observée sur les trajets calculés' },
];

type Unit = 'day' | 'km';
type View = 'chart' | 'table';

/** Un poste d'un camion : en centimes par jour, ou en Mc par km (jours travaillés x 1 000 / km annuels). */
const amount = (t: DashboardTruck, key: keyof Breakdown, unit: Unit, workedDays: number) =>
  unit === 'day' ? t.breakdown![key] : Math.round((t.breakdown![key] * workedDays * 1000) / t.annualKm!);
const show = (value: number, unit: Unit) => (unit === 'day' ? eur(value) + ' /jour' : perKm(value));

const ViewSwitch = ({ value, onChange, labels }: { value: View; onChange: (v: View) => void; labels: [string, string] }) => (
  <Segmented<View> value={value} onChange={onChange} options={[{ value: 'chart', label: labels[0] }, { value: 'table', label: labels[1] }]} />
);

export function BreakdownSection({ dashboard, workedDays }: { dashboard: Dashboard; workedDays: number }) {
  const [unit, setUnit] = useState<Unit>('day');
  const [view, setView] = useState<View>('chart');
  const trucks = dashboard.trucks.filter((t) => t.breakdown && t.annualKm);
  const waiting = dashboard.trucks.filter((t) => !t.breakdown || !t.annualKm);

  // Ensemble de la flotte : moyenne des camions chiffrés, poste par poste
  const average = (key: keyof Breakdown) => (trucks.length ? Math.round(trucks.reduce((sum, t) => sum + amount(t, key, unit, workedDays), 0) / trucks.length) : 0);
  const totalOf = (t: DashboardTruck) => POSTES.reduce((sum, p) => sum + amount(t, p.key, unit, workedDays), 0);
  const global = POSTES.map((p) => ({ ...p, value: average(p.key) }));
  const globalTotal = global.reduce((sum, p) => sum + p.value, 0);
  const max = Math.max(1, ...trucks.map(totalOf));
  const noTolls = global.find((p) => p.key === 'tollsCents')!.value === 0;

  const parts = (items: { key: string; label: string; color: string; value: number }[]): BarPart[] =>
    items.map((p) => ({ ...p, display: show(p.value, unit) }));

  return (
    <Section title="Répartition du prix de revient" extra={
      <Flex gap={8} wrap>
        <Segmented<Unit> value={unit} onChange={setUnit} options={[{ value: 'day', label: 'Par jour' }, { value: 'km', label: 'Au km' }]} />
        <ViewSwitch value={view} onChange={setView} labels={['Graphique', 'Tableau']} />
      </Flex>
    }>
      {!trucks.length ? (
        <EmptyState icon={Truck} text="Aucun camion chiffré. Complétez la fiche coûts d’un camion, avec ses km annuels, pour voir où part l’argent." />
      ) : view === 'table' ? (
        <DataTable<{ id: string; name: string; detail: string; values: number[]; total: number }>
          items={[
            { id: 'all', name: 'Ensemble de la flotte', detail: `moyenne de ${trucks.length} camion${trucks.length > 1 ? 's' : ''}`, values: global.map((p) => p.value), total: globalTotal },
            ...trucks.map((t) => ({ id: t.id, name: t.code, detail: `${t.plate} · ${t.label}`, values: POSTES.map((p) => amount(t, p.key, unit, workedDays)), total: totalOf(t) })),
          ]}
          columns={[
            { title: 'Camion', render: (_, r) => <ObjectCell icon={Truck} title={r.name} detail={r.detail} /> },
            ...POSTES.map((p, i) => ({ title: p.label, align: 'right' as const, render: (_: unknown, r: { values: number[] }) => show(r.values[i], unit).replace(' /jour', '') })),
            { title: 'Total', align: 'right', render: (_, r) => <strong>{show(r.total, unit).replace(' /jour', '')}</strong> },
          ]}
        />
      ) : (
        <>
          <div className="breakdown-global">
            <div>
              <span className="muted">Ensemble de la flotte, {unit === 'day' ? 'par jour de travail' : 'par km parcouru'}</span>
              <span className="cost-big">{show(globalTotal, unit)}</span>
            </div>
            <SegmentedBar name="Répartition de l’ensemble de la flotte" parts={parts(global)} height={28} labels />
          </div>
          <table className="breakdown-legend">
            <thead>
              <tr><th scope="col">Poste</th><th scope="col" className="num">{unit === 'day' ? 'Par jour' : 'Au km'}</th><th scope="col" className="num">Part</th></tr>
            </thead>
            <tbody>
              {global.map((p) => (
                <tr key={p.key}>
                  <td><Swatch color={p.color} /><strong>{p.label}</strong> <span className="muted">{p.hint}</span></td>
                  <td className="num">{show(p.value, unit).replace(' /jour', '')}</td>
                  <td className="num">{globalTotal ? `${Math.round((p.value / globalTotal) * 100)} %` : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h4 className="chart-title">Par camion</h4>
          <Legend items={POSTES.map((p) => ({ color: p.color, label: p.label }))} />
          <div className="truck-bars">
            {trucks.map((t) => (
              <div key={t.id} className="truck-bar">
                <span><strong>{t.code}</strong><span className="muted"> {t.plate}</span></span>
                <div style={{ width: `${Math.max(8, (totalOf(t) / max) * 100)}%` }}>
                  <SegmentedBar name={`Répartition ${t.code}`} height={24} parts={parts(POSTES.map((p) => ({ key: p.key, label: p.label, color: p.color, value: amount(t, p.key, unit, workedDays) })))} />
                </div>
                <strong className="num">{show(totalOf(t), unit)}</strong>
              </div>
            ))}
          </div>
          {waiting.length > 0 && (
            <p className="muted" style={{ marginBottom: 0 }}>
              <StatusTag tone="gold">{waiting.length} camion{waiting.length > 1 ? 's' : ''} à compléter</StatusTag>
              {waiting.slice(0, 8).map((t) => t.code).join(', ')}{waiting.length > 8 ? '…' : ''} : fiche coûts ou km annuels manquants.
            </p>
          )}
        </>
      )}
      <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>
        Prix de revient d’un jour de travail : tracteur du camion, remorque moyenne et conducteur moyen, sur les km annuels prévus de la fiche.
        {noTolls && ' Péages : aucun trajet calculé avec des péages pour l’instant, ils sont comptés à 0.'}
      </p>
    </Section>
  );
}

// ---------- Courbe du gazole ----------
const PERIODS = [{ value: 30, label: '30 jours' }, { value: 90, label: '90 jours' }, { value: 365, label: '12 mois' }];
/** Axe en euros : 2 décimales, 3 quand la courbe varie de moins de 6 centimes (sinon deux graduations affichent la même valeur). */
const axisEuros = (values: (number | null)[]) => {
  const v = values.flatMap((x) => x ?? []);
  const digits = v.length && Math.max(...v) - Math.min(...v) < 6000 ? 3 : 2;
  return (mc: number) => `${(mc / 100_000).toFixed(digits).replace('.', ',')} €`;
};

export function FuelCurveSection({ series, zone }: { series: FuelSeriesPoint[]; zone: string }) {
  const [period, setPeriod] = useState(365);
  const [view, setView] = useState<View>('chart');
  const [active, setActive] = useState<number | null>(null);
  const { message } = App.useApp();
  const { run, pending } = useAction();

  const points = useMemo(() => {
    const since = dayjs().subtract(period, 'day').format('YYYY-MM-DD');
    return series.filter((p) => p.day >= since);
  }, [series, period]);
  const days = points.map((p) => p.day);
  // Jours dont le prix est un exemple (seed de démonstration) : annoncés sur la courbe, jamais présentés comme un relevé
  const demoDays = points.filter((p) => p.demo).length;
  const zoneName = zone === 'FR' ? 'France' : `Départements ${zone.split(',').join(', ')}`;

  /** Même relevé que le bouton des Paramètres : jamais bloquant, la dernière valeur reste utilisée si la source ne répond pas. */
  const refresh = () => void run(async () => {
    const result = await api.post<FuelRefreshResult>('/cost/fuel/refresh');
    if (result.ok) void message.success('Prix du gazole actualisé');
    else void message.warning(`Relevé impossible (${result.results.find((r) => !r.ok)?.error ?? 'source indisponible'}) : le dernier prix enregistré reste utilisé.`, 8);
  });

  return (
    <Section title="Prix du gazole et coût complet au km" extra={
      <Flex gap={8} wrap>
        <Segmented<number> value={period} onChange={(v) => { setPeriod(v); setActive(null); }} options={PERIODS} />
        <ViewSwitch value={view} onChange={setView} labels={['Courbe', 'Tableau']} />
        <Button icon={<RefreshCw size={14} />} loading={pending} onClick={refresh}>Actualiser le prix</Button>
      </Flex>
    }>
      {!points.length ? (
        <EmptyState icon={FuelIcon} text="Aucun relevé du gazole sur cette période. Cliquez sur « Actualiser le prix » pour relever le prix du jour.">
          <Button icon={<RefreshCw size={14} />} loading={pending} onClick={refresh}>Actualiser le prix</Button>
        </EmptyState>
      ) : view === 'table' ? (
        <DataTable<FuelSeriesPoint & { id: string }>
          items={[...points].reverse().map((p) => ({ ...p, id: p.day }))}
          columns={[
            { title: 'Jour', render: (_, p) => dayjs(p.day).format('DD/MM/YYYY') },
            { title: zoneName, align: 'right', render: (_, p) => (p.zoneTtcMc === null ? '-' : perLitre(p.zoneTtcMc).replace('/L', ' TTC/L')) },
            { title: 'France', align: 'right', render: (_, p) => (p.nationalTtcMc === null ? '-' : perLitre(p.nationalTtcMc).replace('/L', ' TTC/L')) },
            { title: 'Stations', align: 'right', render: (_, p) => p.stationCount ?? '-' },
            { title: 'Origine', render: (_, p) => (p.demo ? <StatusTag tone="gold">Démonstration</StatusTag> : <span className="muted">Relevé</span>) },
            { title: TERMS.litre, align: 'right', render: (_, p) => perLitre(p.fuelNetMc) },
            { title: TERMS.full, align: 'right', render: (_, p) => (p.fullPerKmMc === null ? '-' : <strong>{perKm(p.fullPerKmMc)}</strong>) },
          ]}
        />
      ) : (
        <>
          {demoDays > 0 && (
            <Flex gap={8} align="center" wrap style={{ marginBottom: 8 }}>
              <StatusTag tone="gold">Données de démonstration</StatusTag>
              <span className="muted">{demoDays === points.length ? 'Tous les jours affichés' : `${demoDays} jour${demoDays > 1 ? 's' : ''} sur ${points.length}`} ne sont pas des relevés réels.</span>
            </Flex>
          )}
          <h4 className="chart-title">Prix du gazole à la pompe, TTC par litre</h4>
          <Legend items={[{ color: CHART.fuel, label: zoneName }, { color: CHART.driver, label: 'Moyenne nationale' }]} />
          <LineChart name="Prix du gazole TTC par litre" days={days} active={active} onActive={setActive} yFormat={axisEuros(points.flatMap((p) => [p.zoneTtcMc, p.nationalTtcMc]))}
            series={[
              { key: 'zone', label: zoneName, color: CHART.fuel, values: points.map((p) => p.zoneTtcMc), format: (v) => perLitre(v).replace('/L', ' /L') },
              { key: 'fr', label: 'Moyenne nationale', color: CHART.driver, values: points.map((p) => p.nationalTtcMc), format: (v) => perLitre(v).replace('/L', ' /L') },
            ]}
            extra={(i) => points[i].demo ? <div><strong>Donnée de démonstration</strong></div> : points[i].stationCount ? <div className="muted">{points[i].stationCount} stations relevées</div> : null} />

          <h4 className="chart-title" style={{ marginTop: 16 }}>{TERMS.full} de la flotte, avec le gazole de chaque jour</h4>
          <LineChart name={`${TERMS.full} de la flotte`} days={days} active={active} onActive={setActive} yFormat={axisEuros(points.map((p) => p.fullPerKmMc))} height={200}
            series={[{ key: 'km', label: TERMS.full.toLowerCase(), color: '#111111', values: points.map((p) => p.fullPerKmMc), format: (v) => perKm(v) }]}
            extra={(i) => points[i].fuelNetMc === null ? null : <div className="muted">Prix net du litre : {perLitre(points[i].fuelNetMc)}{points[i].demo ? ' (démonstration)' : ''}</div>} />
          {points.length === 1 && (
            <p className="muted" style={{ marginBottom: 0 }}>Un seul relevé pour l’instant : la courbe se dessinera au fil des jours (un relevé automatique est fait chaque jour).</p>
          )}
        </>
      )}
      <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>
        Source : prix des carburants en France (data.economie.gouv.fr). Le coût complet au km (hors péages) est celui de l’ensemble de la flotte (conducteur, véhicules, structure)
        recalculé avec le prix du gazole de chaque jour : seul le carburant change.
      </p>
    </Section>
  );
}
