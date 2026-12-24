import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, Form, Input, Segmented, Skeleton, Tooltip } from 'antd';
import { ArrowLeft, ArrowLeftRight, ArrowRight, Ban, Check, Circle, Container, ReceiptText, Save, Truck } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, errorText, useAction, useApi } from '../api';
import RouteKm from '../components/RouteKm';
import { FormModal, Loaded, SidePanel, StatusTag } from '../components/ui';
import { CHART } from '../tokens';
import { SegmentedBar, Swatch } from './charts';
import { DISCLAIMER, NoSettings } from './Disclaimer';
import { EuroInput, IntInput, McInput } from './fields';
import { dayFr, eur, km, pct, pct2, perKm, perLitre } from './format';
import PickCards, { type Pick } from './PickCards';
import { VerifyYearBadge } from './ToVerify';
import { MODES, Saved, TripDetail } from './TripDetail';
import TripRoad, { ReturnDrawing, type Stop } from './TripRoad';
import type { CostParts, Overview, ReturnMode, TripComputation, TripInput } from './types';

type FormValues = Partial<Omit<TripInput, 'returnMode'>> & { returnMode: ReturnMode };

const START: FormValues = {
  origin: 'Villefranche-sur-Saône', destination: 'Paris', returnMode: 'VIDE', outDays: 1, returnDays: 1, tollsCents: 0, extraFeesCents: 0, shareBasis: 'KM',
  truckId: undefined, trailerId: undefined, driverId: undefined, outKm: undefined, outKmSource: undefined, returnKm: undefined, returnTollsCents: undefined,
  otherKm: undefined, otherDays: undefined, priceCents: undefined, fuelPriceTtcMc: undefined,
};
/** Limites de l'API : au-delà, c'est une faute de frappe. */
const MAX_KM = 20_000;
const MAX_DAYS = 60;
/** Un litre de gazole hors de 0,50 à 5 € est une faute de frappe : on le dit sous le champ et on garde le prix de référence. */
const fuelOk = (mc?: number | null) => mc === undefined || mc === null || (mc >= 50_000 && mc <= 500_000);
/** Marges proposées d'un clic, en % du prix de vente. */
const TARGETS = [5, 10, 15, 20];

/** Valeur qui ne suit la saisie qu'après une courte pause : un calcul par pause, pas un par frappe. */
function useDebounced<T>(value: T, ms: number): T {
  const [kept, setKept] = useState(value);
  const key = JSON.stringify(value);
  useEffect(() => {
    const timer = setTimeout(() => setKept(value), ms);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- la clé JSON suffit
  }, [key, ms]);
  return kept;
}

/** Le corps envoyé à l'API, ou `null` tant qu'il manque l'essentiel. Seuls les champs utiles au mode choisi sont envoyés. */
function toPayload(v: FormValues | undefined): TripInput | null {
  if (!v?.truckId || !v.driverId || !v.outKm) return null;
  const mode = v.returnMode;
  const payload: TripInput = {
    origin: v.origin || 'Départ', destination: v.destination || 'Arrivée', truckId: v.truckId, driverId: v.driverId, returnMode: mode,
    outKm: v.outKm, outDays: v.outDays ?? 1, tollsCents: v.tollsCents ?? 0, extraFeesCents: v.extraFeesCents ?? 0,
  };
  if (v.trailerId) payload.trailerId = v.trailerId;
  if (v.priceCents) payload.priceCents = v.priceCents;
  if (v.fuelPriceTtcMc && fuelOk(v.fuelPriceTtcMc)) payload.fuelPriceTtcMc = v.fuelPriceTtcMc;
  if (mode !== 'TAUX_MOYEN') {
    payload.returnDays = v.returnDays ?? 1;
    if (v.returnKm !== undefined && v.returnKm !== null) payload.returnKm = v.returnKm;
    if (v.returnTollsCents !== undefined && v.returnTollsCents !== null) payload.returnTollsCents = v.returnTollsCents;
  }
  if (mode === 'CHARGE') {
    payload.shareBasis = v.shareBasis ?? 'KM';
    if (v.otherKm !== undefined && v.otherKm !== null) payload.otherKm = v.otherKm;
    if (v.otherDays !== undefined && v.otherDays !== null) payload.otherDays = v.otherDays;
  }
  return payload;
}

/** Calculateur de trajet : quatre questions, et le prix de revient à côté, à jour à chaque réponse. */
export default function TripCalculator() {
  const overview = useApi<Overview>('/cost/overview');
  return <Loaded query={overview}>{(data) => (data.configured ? <Calculator overview={data} /> : <NoSettings />)}</Loaded>;
}

const initials = (name: string) => name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('');

function Calculator({ overview }: { overview: Overview }) {
  const [form] = Form.useForm<FormValues>();
  const values = Form.useWatch([], form);
  const mode = values?.returnMode ?? 'VIDE';
  const payload = useDebounced(toPayload(values), 400);
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState(false);
  const { run, pending } = useAction();
  const top = useRef<HTMLDivElement>(null);
  const question = useRef<HTMLHeadingElement>(null);
  const settings = overview.settings!;

  const compute = useQuery({
    queryKey: ['cost-trip', JSON.stringify(payload)],
    queryFn: () => api.post<TripComputation>('/cost/trip/compute', payload),
    enabled: payload !== null,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const data = payload && !compute.isError ? compute.data : undefined;
  const fresh = !!data && !compute.isFetching;

  /** Change de question : le titre reçoit le focus, pour que le clavier et le lecteur d'écran suivent. */
  const go = (next: number) => {
    setStep(next);
    setTimeout(() => question.current?.focus({ preventScroll: true }));
  };

  // Seuls ceux qui ont une fiche coûts sont utilisables ; les autres sont nommés sous les cartes
  const vehicles = (rows: Overview['trucks'], icon: ReactNode): Pick[] =>
    (rows ?? []).filter((r) => r.hasSheet).map((r) => ({ value: r.id, title: r.code, detail: r.plate, icon }));
  const trucks = vehicles(overview.trucks, <Truck />);
  const trailers: Pick[] = [{ value: '', title: 'Sans', detail: 'Camion seul', icon: <Ban /> }, ...vehicles(overview.trailers, <Container />)];
  const drivers = (overview.drivers ?? []).filter((r) => r.hasSheet).map((r): Pick => ({ value: r.id, title: r.name, icon: initials(r.name) }));
  const missing = [...(overview.trucks ?? []), ...(overview.trailers ?? []), ...(overview.drivers ?? [])].filter((r) => !r.hasSheet).map((r) => ('code' in r ? r.code : r.name));

  const truck = trucks.find((o) => o.value === values?.truckId);
  const driver = drivers.find((o) => o.value === values?.driverId);
  const price = values?.priceCents;
  const stops: Stop[] = [
    { label: 'Trajet', done: !!values?.outKm, answer: values?.outKm ? `${values.origin || 'Départ'} → ${values.destination || 'Arrivée'}, ${km(values.outKm)}` : undefined },
    { label: 'Équipage', done: !!truck && !!driver, answer: [truck?.title, driver?.title].filter(Boolean).join(', ') || undefined },
    { label: 'Retour', done: step > 2 || (!!truck && !!driver), answer: MODES[mode].label },
    { label: 'Prix de vente', done: !!price, answer: price ? `${eur(price)} HT` : 'Facultatif' },
  ];
  const titles = [
    ['Où va la marchandise ?', 'Les km se calculent tout seuls d’après les deux villes.'],
    ['Qui roule, et avec quel camion ?', 'Chaque camion et chaque conducteur a son propre coût.'],
    ['Que fait le camion au retour ?', 'Un retour à vide coûte autant qu’un aller : il pèse lourd dans le prix.'],
    ['À quel prix le vendre ?', 'Choisissez une marge, ou saisissez votre prix.'],
  ][step];

  const swap = () => form.setFieldsValue({ origin: values?.destination, destination: values?.origin });
  const badFuel = !fuelOk(values?.fuelPriceTtcMc);
  const hidden = (i: number) => ({ className: 'quiz-fields', hidden: step !== i });

  return (
    <div ref={top} className="trip">
      <TripRoad stops={stops} step={step} onStep={go} />
      <div className="trip-columns">
        <section className="quiz" aria-labelledby="question">
          <header>
            <h2 id="question" ref={question} tabIndex={-1}>{titles[0]}</h2>
            <p>{titles[1]}</p>
          </header>
          {/* Toutes les questions restent dans le formulaire : passer de l'une à l'autre n'efface rien */}
          <Form<FormValues> form={form} layout="vertical" initialValues={START} onFinish={() => (step < 3 ? go(step + 1) : fresh && setSaving(true))}>
            <div {...hidden(0)}>
              <div className="quiz-cities">
                <Form.Item name="origin" label="Départ"><Input size="large" placeholder="Villefranche-sur-Saône" maxLength={120} /></Form.Item>
                <Tooltip title="Inverser le départ et l’arrivée"><Button type="text" shape="circle" icon={<ArrowLeftRight />} aria-label="Inverser le départ et l’arrivée" onClick={swap} /></Tooltip>
                <Form.Item name="destination" label="Arrivée"><Input size="large" placeholder="Paris" maxLength={120} /></Form.Item>
              </div>
              <div className="quiz-three quiz-route">
                <RouteKm name="outKm" sourceName="outKmSource" label="Km aller (en charge)" origin={values?.origin ?? ''} destination={values?.destination ?? ''}
                  render={(props) => <IntInput suffix="km" max={MAX_KM} {...props} />} />
                <Form.Item name="outDays" label="Jours aller"><IntInput suffix="j" max={MAX_DAYS} /></Form.Item>
                <Form.Item name="tollsCents" label="Péages aller"><EuroInput /></Form.Item>
              </div>
            </div>

            <div {...hidden(1)}>
              <Form.Item name="truckId" label="Camion"><PickCards label="Camion" options={trucks} /></Form.Item>
              <Form.Item name="trailerId" label="Remorque"><PickCards label="Remorque" options={trailers} /></Form.Item>
              <Form.Item name="driverId" label="Conducteur"><PickCards label="Conducteur" options={drivers} /></Form.Item>
              {missing.length > 0 && <p className="muted">Absents, faute de fiche coûts : {missing.slice(0, 5).join(', ')}{missing.length > 5 && ` et ${missing.length - 5} autres`}. <Link to="?onglet=fiches">Compléter les fiches</Link></p>}
            </div>

            <div {...hidden(2)}>
              <Form.Item name="returnMode">
                <PickCards big label="Retour" options={(Object.keys(MODES) as ReturnMode[]).map((value) => ({ value, title: MODES[value].label, detail: MODES[value].short, icon: <ReturnDrawing mode={value} /> }))} />
              </Form.Item>
              {mode === 'TAUX_MOYEN' ? <p className="muted">Km à vide ajoutés : {pct(settings.emptyKmRatePpm)} des km totaux. Le taux se règle dans Paramètres › Prix de revient.</p> : (
                <div className="quiz-three">
                  <Form.Item name="returnKm" label="Km retour"><IntInput suffix="km" max={MAX_KM} placeholder={values?.outKm ? `${values.outKm}, comme l’aller` : 'Comme l’aller'} /></Form.Item>
                  <Form.Item name="returnDays" label="Jours retour"><IntInput suffix="j" max={MAX_DAYS} /></Form.Item>
                  <Form.Item name="returnTollsCents" label="Péages retour"><EuroInput placeholder="Comme l’aller" /></Form.Item>
                </div>
              )}
              {mode === 'CHARGE' && (
                <div className="quiz-three">
                  <Form.Item name="shareBasis" label="Partager le coût selon"><Segmented block options={[{ value: 'KM', label: 'Les km' }, { value: 'DAYS', label: 'Les jours' }]} /></Form.Item>
                  {(values?.shareBasis ?? 'KM') === 'KM'
                    ? <Form.Item name="otherKm" label="Km de l’autre mission"><IntInput suffix="km" placeholder="Comme le retour" max={MAX_KM} /></Form.Item>
                    : <Form.Item name="otherDays" label="Jours de l’autre mission"><IntInput suffix="j" placeholder="Comme le retour" max={MAX_DAYS} /></Form.Item>}
                </div>
              )}
            </div>

            <div {...hidden(3)}>
              <div className="quiz-price">
                <Form.Item name="priceCents" label="Prix proposé au client (HT)"><EuroInput /></Form.Item>
                <div className="targets" role="group" aria-label="Marge visée">
                  <span>Marge visée</span>
                  {TARGETS.map((rate) => {
                    // Prix arrondi à l'euro supérieur : la marge visée est toujours atteinte
                    const target = data && Math.ceil(data.trip.total.totalCents / (1 - rate / 100) / 100) * 100;
                    return <button key={rate} type="button" disabled={!fresh} aria-pressed={!!target && target === price} onClick={() => form.setFieldValue('priceCents', target)}><strong>{rate} %</strong>{target ? eur(target).replace(',00', '') : '-'}</button>;
                  })}
                </div>
              </div>
              {data ? <MarginGauge cost={data.trip.total.totalCents} price={price ?? null} alertPpm={settings.marginAlertPpm} /> : !payload && <p className="muted">Répondez d’abord aux questions 1 et 2 : les prix conseillés s’afficheront ici.</p>}
              <div className="quiz-three">
                <Form.Item name="extraFeesCents" label="Frais spécifiques"><EuroInput /></Form.Item>
                <Form.Item name="fuelPriceTtcMc" label="Gazole de ma carte (TTC)" validateStatus={badFuel ? 'error' : undefined}
                  help={badFuel ? 'Un litre coûte entre 0,50 et 5 €. Exemple : 1,95' : undefined}
                  extra={badFuel ? undefined : 'Vide : prix de référence'}>
                  <McInput suffix="€/L" placeholder={overview.fuel ? perLitre(overview.fuel.ttcMc).replace(' €/L', '') : undefined} />
                </Form.Item>
              </div>
            </div>

            <footer>
              {step > 0 && <Button icon={<ArrowLeft />} onClick={() => go(step - 1)}>Précédent</Button>}
              {step < 3
                ? <Button type="primary" htmlType="submit" icon={<ArrowRight />} iconPlacement="end">Continuer</Button>
                : <Button type="primary" htmlType="submit" icon={<Save />} disabled={!fresh}>Enregistrer ce calcul</Button>}
            </footer>
          </Form>
        </section>

        <section className="ticket" aria-label="Prix de revient" aria-live="polite" aria-busy={compute.isFetching}>
          {data ? <Ticket data={data} refreshing={compute.isFetching} onDetail={() => setDetail(true)} />
            : payload && compute.isError ? (
              <div className="ticket-empty">
                <h3>Le calcul n’a pas abouti</h3>
                <p>{errorText(compute.error)}</p>
                <Button onClick={() => void compute.refetch()}>Réessayer</Button>
              </div>
            ) : payload ? <Skeleton active paragraph={{ rows: 8 }} /> : (
              <div className="ticket-empty">
                <h3>Votre prix de revient</h3>
                <p>Il s’affichera ici dès que ces trois réponses seront données.</p>
                <ul>
                  {([['Les km de l’aller', !!values?.outKm, 0], ['Le camion', !!truck, 1], ['Le conducteur', !!driver, 1]] as const).map(([label, ok, to]) => (
                    <li key={label} className={ok ? 'ok' : undefined}>{ok ? <Check aria-label="Fait" /> : <Circle aria-label="À faire" />}{ok ? label : <button type="button" onClick={() => go(to)}>{label}</button>}</li>
                  ))}
                </ul>
              </div>
            )}
          <p className="ticket-foot">{DISCLAIMER}</p>
        </section>
      </div>

      <SidePanel title="Détail du calcul" size="min(760px, 95vw)" open={detail && !!data} onClose={() => setDetail(false)}>{data && <TripDetail data={data} />}</SidePanel>
      <FormModal title="Enregistrer ce calcul" open={saving} onClose={() => setSaving(false)} pending={pending} okText="Enregistrer"
        onSubmit={(v: { label?: string }) => run(() => api.post('/cost/calculations', { ...payload, ...(values?.outKmSource ? { outKmSource: values.outKmSource } : {}), label: v.label || undefined }), 'Calcul enregistré')}>
        <p className="muted">Le calcul est figé avec les taux {data?.settingsYear} et le prix du gazole d’aujourd’hui : il ne changera plus.</p>
        <Form.Item name="label" label="Nom (facultatif)"><Input placeholder="Villefranche-sur-Saône → Paris, client X" maxLength={120} /></Form.Item>
      </FormModal>
      <Saved onReopen={(input) => {
        form.setFieldsValue({ ...START, ...input });
        go(3);
        top.current?.scrollIntoView({ block: 'start' });
      }} />
    </div>
  );
}

const PARTS: { key: keyof CostParts; label: string; help: string; color: string }[] = [
  { key: 'ckCents', label: 'Rouler', help: 'carburant, pneus, entretien', color: CHART.fuel },
  { key: 'ccCents', label: 'Conducteur', help: 'salaire, charges, frais', color: CHART.driver },
  { key: 'cjCents', label: 'Véhicules', help: 'loyer, assurance, structure', color: CHART.vehicle },
  { key: 'tollsCents', label: 'Péages', help: 'aller et retour', color: CHART.tolls },
  { key: 'feesCents', label: 'Frais spécifiques', help: '', color: CHART.structure },
];

/** Le prix de revient en un coup d'œil ; tout le reste est dans « Voir le détail ». */
function Ticket({ data, refreshing, onDetail }: { data: TripComputation; refreshing: boolean; onDetail: () => void }) {
  const { trip, fuel } = data;
  const parts = PARTS.map((p) => ({ ...p, value: trip.total[p.key], display: eur(trip.total[p.key]) })).filter((p) => p.value > 0);
  const stale = fuel.day !== null && (fuel.ageDays ?? 0) > 1;
  return (
    <div className={refreshing ? 'ticket-body ticket-wait' : 'ticket-body'}>
      <header>
        <h3>Prix de revient</h3>
        {data.toVerify && <VerifyYearBadge year={data.settingsYear} />}
      </header>
      <strong className="ticket-total">{eur(trip.total.totalCents)}</strong>
      <p className="muted">{MODES[trip.mode].total} · {km(trip.total.km)} · {trip.total.days} jour{trip.total.days > 1 ? 's' : ''}{trip.costPerKmMc !== null && ` · ${perKm(trip.costPerKmMc)}`}</p>
      <SegmentedBar name="Répartition du prix de revient" height={30} labels parts={parts} />
      <dl>
        {parts.map((p) => <div key={p.key}><dt><Swatch color={p.color} />{p.label} <span>{p.help}</span></dt><dd>{p.display}</dd></div>)}
      </dl>
      {trip.priceCents !== null && trip.marginCents !== null && (
        <div className="ticket-margin">
          <span>Marge sur {eur(trip.priceCents)}</span>
          <strong>{eur(trip.marginCents)} · {pct2(trip.marginPercent)}</strong>
          {trip.marginLevel === 'NEGATIVE' && <StatusTag tone="red">Vendu à perte</StatusTag>}
          {trip.marginLevel === 'LOW' && <StatusTag tone="gold">Marge sous le seuil d’alerte</StatusTag>}
          {trip.marginLevel === 'OK' && <StatusTag tone="green">Marge correcte</StatusTag>}
        </div>
      )}
      {stale && <StatusTag tone="gold">Gazole : prix du {dayFr(fuel.day)}</StatusTag>}
      {data.warnings.map((w) => <StatusTag key={w} tone="gold">{w}</StatusTag>)}
      <Button icon={<ReceiptText />} onClick={onDetail}>Voir le détail du calcul</Button>
    </div>
  );
}

/** Où se place le prix : à perte, marge faible ou marge correcte (seuil d'alerte des paramètres). */
function MarginGauge({ cost, price, alertPpm }: { cost: number; price: number | null; alertPpm: number }) {
  const safe = cost / (1 - Math.min(alertPpm, 900_000) / 1_000_000);
  const low = cost * 0.8;
  const high = Math.max(cost * 1.4, safe * 1.1);
  const at = (cents: number) => `${Math.min(100, Math.max(0, ((cents - low) / (high - low)) * 100))}%`;
  return (
    <div className="gauge" role="img" aria-label={`Vendu à perte sous ${eur(cost)}, marge correcte à partir de ${eur(safe)}.${price ? ` Votre prix : ${eur(price)}.` : ''}`}>
      <div className="gauge-bar">
        <span className="gauge-loss" style={{ width: at(cost) }} />
        <span className="gauge-low" style={{ width: `calc(${at(safe)} - ${at(cost)})` }} />
        <span className="gauge-good" />
        {price ? <i style={{ left: at(price) }} /> : null}
      </div>
      <div className="gauge-text"><span>À perte</span><span style={{ left: at(cost) }}>Coût : {eur(cost)}</span><span>Marge correcte</span></div>
    </div>
  );
}
