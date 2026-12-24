// Graphiques du résultat de gestion : où va l'argent, résultat par camion, tendance sur six périodes.
// Dessinés avec les composants de cost/charts.tsx ; couleurs validées (écart de teinte, contraste) ; chaque valeur est aussi écrite.
import { Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useApi } from '../api';
import { Section } from '../components/ui';
import { Legend, LineChart, SegmentedBar, type BarPart } from '../cost/charts';
import { eur } from '../cost/format';
import { CHART, GREEN, INK, INK_2, RED } from '../tokens';
import type { ProfitTrend, Profitability } from '../types';

const compact = (euros: number) => (Math.abs(euros) >= 1000 ? `${(euros / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k€` : `${Math.round(euros)} €`);
const signed = (cents: number) => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${eur(Math.abs(cents))}`;

/** Libellé court d'une période sous la courbe. */
const weekLabel = (iso: string) => `sem. ${dayjs(iso).format('DD/MM')}`;

// ---------- Où va le chiffre d'affaires : les postes de coûts, en parts de leur total ----------
function CostBar({ data }: { data: Profitability }) {
  const { costs } = data;
  const parts: BarPart[] = [
    { key: 'missions', label: 'Missions facturées', color: CHART.fuel, value: costs.missionsCents, display: eur(costs.missionsCents) },
    { key: 'maintenance', label: 'Entretien réel', color: CHART.vehicle, value: Math.max(0, costs.maintenanceCents), display: eur(costs.maintenanceCents) },
    { key: 'expenses', label: 'Frais réels', color: CHART.structure, value: costs.expensesCents, display: eur(costs.expensesCents) },
    ...(costs.chargesCents ? [{ key: 'charges', label: 'Charges de la société', color: CHART.tolls, value: costs.chargesCents, display: eur(costs.chargesCents) }] : []),
    { key: 'idle', label: 'Camions à l’arrêt', color: CHART.driver, value: costs.idleCents, display: eur(costs.idleCents) },
  ];
  return (
    <Section title="Répartition des coûts">
      <SegmentedBar name="Répartition des coûts de la période" parts={parts} labels />
      <Legend items={parts.map((p) => ({ color: p.color, label: `${p.label} ${p.display}` }))} />
      {costs.maintenanceCents < 0 && <p className="muted" style={{ marginBottom: 0 }}>L’entretien réel est inférieur à l’entretien estimé : l’écart ({eur(costs.maintenanceCents)}) vient en déduction des coûts.</p>}
    </Section>
  );
}

// ---------- Résultat par camion : vert au-dessus de zéro, rouge en dessous, valeur écrite à côté ----------
function TruckBars({ data }: { data: Profitability }) {
  const rows = data.byTruck.filter((t) => t.truckId).sort((a, b) => b.resultCents - a.resultCents);
  if (!rows.length) return null;
  const max = Math.max(...rows.map((t) => Math.abs(t.resultCents)), 1);
  return (
    <Section title="Résultat par camion">
      <div role="list" style={{ display: 'grid', gap: 6 }}>
        {rows.map((t) => {
          const share = (Math.abs(t.resultCents) / max) * 50;
          const text = `${signed(t.resultCents)}${t.resultPercent !== null ? ` (${t.resultPercent.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %)` : ''}`;
          return (
            <div key={t.truckId} role="listitem" aria-label={`${t.code} : ${text}`} style={{ display: 'grid', gridTemplateColumns: '84px minmax(0, 1fr) minmax(0, 170px)', gap: 12, alignItems: 'center' }}>
              <strong>{t.code}</strong>
              <div aria-hidden style={{ position: 'relative', height: 18 }}>
                <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, background: INK_2 }} />
                <div style={{ position: 'absolute', top: 2, bottom: 2, width: `${share}%`, borderRadius: 4, background: t.resultCents < 0 ? RED : GREEN, ...(t.resultCents < 0 ? { right: '50%' } : { left: '50%' }) }} />
              </div>
              <span style={{ color: INK, fontVariantNumeric: 'tabular-nums' }}>{text}</span>
            </div>
          );
        })}
      </div>
      <p className="muted" style={{ marginBottom: 0 }}>Barre à droite : résultat positif ; à gauche : perte. Le camion à l’arrêt porte ses coûts fixes sans chiffre d’affaires.</p>
    </Section>
  );
}

// ---------- Tendance : chiffre d'affaires, coûts et résultat des six dernières périodes ----------
/** Tendance : les six dernières semaines jusqu'à la période affichée (au plus aujourd'hui), sans semaine d'avant la première activité. */
function Trend({ date }: { date: string }) {
  const query = useApi<ProfitTrend>('/profitability/trend', { params: { date } });
  const [active, setActive] = useState<number | null>(null);
  const points = query.data?.points ?? [];
  const euros = (pick: (p: ProfitTrend['points'][number]) => number) => points.map((p) => pick(p) / 100);
  const labelOf = new Map(points.map((p) => [p.from, p.label]));
  return (
    <Section title="Tendance : les six dernières semaines">
      <Legend items={[{ color: CHART.fuel, label: 'Chiffre d’affaires HT' }, { color: CHART.vehicle, label: 'Coûts estimés' }, { color: CHART.structure, label: 'Résultat' }]} />
      {query.isLoading ? <Skeleton active title={false} paragraph={{ rows: 5 }} /> : !points.length ? <p className="muted">Pas encore d’activité enregistrée.</p> : (
        <LineChart
          name="Chiffre d’affaires, coûts et résultat des six dernières périodes"
          days={points.map((p) => p.from)} active={active} onActive={setActive} yFormat={compact} dots height={240}
          xLabel={weekLabel} tipTitle={(iso) => labelOf.get(iso) ?? iso}
          series={[
            { key: 'revenue', label: 'Chiffre d’affaires HT', color: CHART.fuel, values: euros((p) => p.revenueCents), format: compact },
            { key: 'cost', label: 'Coûts estimés', color: CHART.vehicle, values: euros((p) => p.costCents), format: compact },
            { key: 'result', label: 'Résultat', color: CHART.structure, values: euros((p) => p.resultCents), format: compact },
          ]}
          extra={(i) => (points[i].resultPercent === null ? null : <div className="muted">Marge : {points[i].resultPercent.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</div>)}
        />
      )}
      <p className="muted" style={{ marginBottom: 0 }}>Une semaine sans facture émise montre ses coûts sans chiffre d’affaires : les coûts d’une mission comptent à la période de sa première facture.</p>
    </Section>
  );
}

export default function ProfitCharts({ data }: { data: Profitability }) {
  return (
    <>
      <CostBar data={data} />
      <TruckBars data={data} />
      <Trend date={data.period.to} />
    </>
  );
}
