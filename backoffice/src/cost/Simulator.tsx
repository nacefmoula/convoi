// Tableau de bord : simulateur « et si ». Le serveur recalcule avec le moteur des écrans ; rien n'est enregistré.
import { TERMS } from './terms';
import { Alert, Button, Flex, InputNumber, Slider } from 'antd';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Equal, RotateCcw } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api, errorText } from '../api';
import { Section } from '../components/ui';
import { eur, perKm } from './format';
import type { Overview, Simulation } from './types';

type Start = NonNullable<Overview['dashboard']>['simulator'];

/** Valeur qui ne suit le curseur qu'après un court répit : le serveur n'est pas interrogé à chaque pixel. */
function useDebounced<T>(value: T, ms = 150): T {
  const [late, setLate] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setLate(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return late;
}

/** Repère sous un curseur : sur une seule ligne (sinon « +30 % » se coupe en deux). */
const mark = (label: string) => ({ label, style: { whiteSpace: 'nowrap' as const, fontSize: 13, color: 'var(--ink-2)' } });

const signed = (value: number, suffix = ' %') => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}${suffix}`;

export default function Simulator({ start, trucks }: { start: Start; trucks: number }) {
  const [fuelPct, setFuel] = useState(0);
  const [salaryPct, setSalary] = useState(0);
  const [emptyKmPct, setEmpty] = useState(start.emptyKmPct);
  const [tripKm, setKm] = useState(start.tripKm);
  const [tripDays, setDays] = useState(start.tripDays);
  const [tripTolls, setTolls] = useState(start.tripTollsCents / 100);

  const inputs = useDebounced({ fuelPct, salaryPct, emptyKmPct, tripKm, tripDays, tripTollsCents: Math.round(tripTolls * 100) });
  const query = useQuery({
    queryKey: ['/cost/simulate', inputs],
    queryFn: () => api.post<Simulation>('/cost/simulate', inputs),
    placeholderData: keepPreviousData, // pendant le recalcul, les chiffres restent affichés (pas de saut de page)
    enabled: trucks > 0,
  });
  const changed = fuelPct !== 0 || salaryPct !== 0 || emptyKmPct !== start.emptyKmPct || tripKm !== start.tripKm || tripDays !== start.tripDays || Math.round(tripTolls * 100) !== start.tripTollsCents;
  const reset = () => {
    setFuel(0); setSalary(0); setEmpty(start.emptyKmPct); setKm(start.tripKm); setDays(start.tripDays); setTolls(start.tripTollsCents / 100);
  };

  const sim = query.data;
  return (
    <Section title="Simulateur « et si »" extra={<Button icon={<RotateCcw size={14} />} disabled={!changed} onClick={reset}>Remettre les valeurs actuelles</Button>}>
      <p className="muted" style={{ marginTop: 0 }}>Déplacez les curseurs pour voir l’effet sur le prix de revient. C’est une simulation : rien n’est enregistré.</p>
      {trucks === 0 ? (
        <Alert type="info" showIcon title="Aucun camion chiffré : complétez la fiche coûts d’un camion et d’un conducteur pour simuler." />
      ) : (
        <>
          <div className="sim-grid">
            <Lever label="Prix du gazole" value={signed(fuelPct)} hint="à la pompe">
              <Slider min={-20} max={30} step={1} value={fuelPct} onChange={setFuel} marks={{ '-20': mark('−20 %'), 0: mark('0'), 30: mark('+30 %') }} ariaLabelForHandle="Variation du prix du gazole, en pourcentage" tooltip={{ formatter: (v) => signed(v ?? 0) }} />
            </Lever>
            <Lever label="Salaires" value={signed(salaryPct)} hint="salaires et primes ; charges recalculées">
              <Slider min={0} max={10} step={1} value={salaryPct} onChange={setSalary} marks={{ 0: mark('0'), 10: mark('+10 %') }} ariaLabelForHandle="Revalorisation des salaires, en pourcentage" tooltip={{ formatter: (v) => signed(v ?? 0) }} />
            </Lever>
            <Lever label="Km à vide" value={`${emptyKmPct} %`} hint={`actuellement ${start.emptyKmPct} %`}>
              <Slider min={0} max={40} step={1} value={emptyKmPct} onChange={setEmpty} marks={{ 0: mark('0 %'), 40: mark('40 %') }} ariaLabelForHandle="Taux de kilomètres à vide, en pourcentage" tooltip={{ formatter: (v) => `${v} %` }} />
            </Lever>
          </div>

          <Flex gap={16} wrap align="center" className="sim-trip">
            <strong>Trajet type</strong>
            <label>Km en charge <InputNumber min={1} max={5000} step={10} precision={0} value={tripKm} onChange={(v) => setKm(v ?? start.tripKm)} style={{ width: 96 }} /></label>
            <label>Jours <InputNumber min={0} max={30} precision={0} value={tripDays} onChange={(v) => setDays(v ?? 1)} style={{ width: 72 }} /></label>
            <label>Péages <InputNumber min={0} max={100000} step={5} precision={2} decimalSeparator="," value={tripTolls} onChange={(v) => setTolls(v ?? 0)} suffix="€" style={{ width: 120 }} /></label>
            {!start.tollsKnown && <span className="muted">Aucun péage connu : à saisir.</span>}
          </Flex>

          {query.isError && <Alert type="warning" showIcon style={{ marginTop: 16 }} title={errorText(query.error)} />}
          {sim && (
            <div className="sim-results" style={{ opacity: query.isPlaceholderData ? 0.6 : 1 }} aria-live="polite">
              <Result title={`${TERMS.full} parcouru`} now={sim.scenario.perKmMc} before={sim.baseline.perKmMc} format={perKm} hint="coût kilométrique, conducteur, véhicules et structure, sur tous les km, hors péages" />
              <Result title={`${TERMS.full} en charge`} now={sim.scenario.perLoadedKmMc} before={sim.baseline.perLoadedKmMc} format={perKm} hint="les km à vide sont payés par les km chargés : le prix minimum à facturer au km" />
              <Result
                title={`Coût du trajet type (${tripKm} km, ${tripDays} jour${tripDays > 1 ? 's' : ''})`}
                now={sim.scenario.trip?.totalCents ?? null} before={sim.baseline.trip?.totalCents ?? null} format={eur}
                hint={sim.scenario.trip ? `${sim.scenario.trip.km} km en tout dont ${sim.scenario.trip.emptyKm} à vide, péages compris` : ''} />
            </div>
          )}
        </>
      )}
    </Section>
  );
}

const Lever = ({ label, value, hint, children }: { label: string; value: string; hint: string; children: ReactNode }) => (
  <div className="sim-lever">
    <Flex justify="space-between" align="baseline">
      <strong>{label}</strong>
      <span className="cost-medium">{value}</span>
    </Flex>
    <span className="muted">{hint}</span>
    {children}
  </div>
);

/** Résultat simulé, la valeur d'aujourd'hui, et l'écart : flèche + signe + texte (jamais la couleur seule). */
function Result({ title, now, before, format, hint }: { title: string; now: number | null; before: number | null; format: (v: number) => string; hint: string }) {
  const diff = now !== null && before !== null ? now - before : null;
  const percent = diff !== null && before ? (diff / before) * 100 : null;
  const Icon = diff === null || diff === 0 ? Equal : diff > 0 ? ArrowUp : ArrowDown;
  return (
    <div className="sim-result">
      <span className="figure-title">{title}</span>
      <span className="cost-big">{now === null ? '-' : format(now)}</span>
      {diff !== null && before !== null && (
        <span className="sim-delta">
          <Icon size={16} aria-hidden />
          {diff === 0 ? 'Comme aujourd’hui' : <>{diff > 0 ? '+' : '−'}{format(Math.abs(diff))} ({percent === null ? '' : `${diff > 0 ? '+' : '−'}${Math.abs(percent).toFixed(1).replace('.', ',')} %`})</>}
        </span>
      )}
      {before !== null && <span className="muted">Aujourd’hui : {format(before)}</span>}
      <span className="muted">{hint}</span>
    </div>
  );
}
