import { TERMS } from './terms';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, Col, Descriptions, Drawer, Flex, Form, Input, Row, Segmented, Select, Skeleton, Table } from 'antd';
import { Eye, Info, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, useAction, useApi } from '../api';
import RouteKm from '../components/RouteKm';
import { DataTable, FormModal, Loaded, RowActions, Section, StatusTag, useConfirm } from '../components/ui';
import { dateTime } from '../format';
import { Disclaimer, NoSettings, REDUCTIONS_NOTE } from './Disclaimer';
import { EuroInput, IntInput, McInput } from './fields';
import { dayFr, eur, km, pct, pct2, perKm, perLitre } from './format';
import { VerifyYearBadge } from './ToVerify';
import type { Calculation, CalculationRow, CostParts, Overview, ReturnMode, TripComputation, TripInput } from './types';

const MODES: Record<ReturnMode, { label: string; help: string; total: string }> = {
  VIDE: { label: 'Retour à vide', help: 'Le retour est entièrement compté dans le prix de l’aller : le plus prudent.', total: 'Aller + retour' },
  CHARGE: { label: 'Retour chargé', help: 'Le retour est rattaché à une autre mission : le coût de l’aller-retour est réparti entre les deux, au prorata des km ou des jours.', total: 'Votre part de l’aller-retour' },
  TAUX_MOYEN: { label: 'Taux moyen', help: 'On ajoute les km à vide moyens de l’entreprise au lieu du retour réel : utile pour une grille tarifaire.', total: 'Aller + km à vide moyens' },
};

type FormValues = Partial<Omit<TripInput, 'returnMode'>> & { returnMode: ReturnMode };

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
  if (!v?.truckId || !v.driverId || v.outKm === undefined || v.outKm === null) return null;
  const mode = v.returnMode;
  const payload: TripInput = {
    origin: v.origin || 'Départ', destination: v.destination || 'Arrivée', truckId: v.truckId, driverId: v.driverId, returnMode: mode,
    outKm: v.outKm, ...(v.outKmSource ? { outKmSource: v.outKmSource } : {}), outDays: v.outDays ?? 1, tollsCents: v.tollsCents ?? 0, extraFeesCents: v.extraFeesCents ?? 0,
  };
  if (v.trailerId) payload.trailerId = v.trailerId;
  if (v.priceCents) payload.priceCents = v.priceCents;
  if (v.fuelPriceTtcMc) payload.fuelPriceTtcMc = v.fuelPriceTtcMc;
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

/** Calculateur de trajet : tout se met à jour pendant la saisie. */
export default function TripCalculator() {
  const overview = useApi<Overview>('/cost/overview');
  return (
    <>
      <Disclaimer />
      <Loaded query={overview}>{(data) => (data.configured ? <Calculator overview={data} /> : <NoSettings />)}</Loaded>
    </>
  );
}

function Calculator({ overview }: { overview: Overview }) {
  const [form] = Form.useForm<FormValues>();
  const values = Form.useWatch([], form);
  const mode = values?.returnMode ?? 'VIDE';
  const payload = useDebounced(toPayload(values), 400);
  const [saving, setSaving] = useState(false);
  const { run, pending } = useAction();

  const compute = useQuery({
    queryKey: ['cost-trip', JSON.stringify(payload)],
    queryFn: () => api.post<TripComputation>('/cost/trip/compute', payload),
    enabled: payload !== null,
    placeholderData: keepPreviousData,
    retry: false,
  });

  // Les véhicules et conducteurs qui ont une fiche d'abord : ce sont les seuls utilisables
  const option = (rows: { id: string; code?: string; plate?: string; name?: string; hasSheet: boolean }[], what: string) =>
    [...rows].sort((a, b) => Number(b.hasSheet) - Number(a.hasSheet)).map((r) => ({ value: r.id, disabled: !r.hasSheet, label: `${r.name ?? `${r.code} · ${r.plate}`}${r.hasSheet ? '' : ` (${what} à compléter)`}` }));
  const trucks = option(overview.trucks ?? [], 'fiche coûts');
  const missing = [...(overview.trucks ?? []), ...(overview.drivers ?? [])].some((r) => !r.hasSheet);
  const settings = overview.settings!;

  return (
    <>
      <Row gutter={16}>
        <Col xs={24} xl={11}>
          <Section title="Trajet">
            <Form<FormValues> form={form} layout="vertical" initialValues={{ origin: 'Villefranche-sur-Saône', destination: 'Paris', returnMode: 'VIDE', outDays: 1, returnDays: 1, tollsCents: 0, extraFeesCents: 0, shareBasis: 'KM' }}>
              <Row gutter={12}>
                <Col span={12}><Form.Item name="origin" label="Départ"><Input placeholder="Villefranche-sur-Saône" /></Form.Item></Col>
                <Col span={12}><Form.Item name="destination" label="Arrivée"><Input placeholder="Paris" /></Form.Item></Col>
              </Row>
              <Row gutter={12}>
                <Col span={12}><Form.Item name="truckId" label="Camion"><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Camion" options={trucks} /></Form.Item></Col>
                <Col span={12}><Form.Item name="trailerId" label="Remorque"><Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Sans" options={option(overview.trailers ?? [], 'fiche coûts')} /></Form.Item></Col>
              </Row>
              <Form.Item name="driverId" label="Conducteur"><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Conducteur" options={option(overview.drivers ?? [], 'fiche')} /></Form.Item>
              {missing && <p className="muted" style={{ marginTop: -8 }}>Les camions et conducteurs sans fiche se complètent dans l’onglet <Link to="?onglet=fiches">Fiches coûts</Link>.</p>}
              <Form.Item name="returnMode" label="Retour" extra={MODES[mode].help}>
                <Segmented block options={(Object.keys(MODES) as ReturnMode[]).map((value) => ({ value, label: MODES[value].label }))} />
              </Form.Item>
              <Row gutter={12}>
                <Col span={8}>
                  <RouteKm name="outKm" sourceName="outKmSource" label="Km aller (en charge)" origin={values?.origin ?? ''} destination={values?.destination ?? ''}
                    render={(props) => <IntInput suffix="km" {...props} />} />
                </Col>
                {mode !== 'TAUX_MOYEN' && <Col span={8}><Form.Item name="returnKm" label="Km retour" extra="Vide : comme l’aller"><IntInput suffix="km" /></Form.Item></Col>}
                {mode === 'TAUX_MOYEN' && <Col span={16}><p className="muted" style={{ marginTop: 30 }}>Km à vide ajoutés : {pct(settings.emptyKmRatePpm)} des km totaux.</p></Col>}
              </Row>
              <Row gutter={12}>
                <Col span={8}><Form.Item name="outDays" label="Jours aller"><IntInput suffix="j" /></Form.Item></Col>
                {mode !== 'TAUX_MOYEN' && <Col span={8}><Form.Item name="returnDays" label="Jours retour"><IntInput suffix="j" /></Form.Item></Col>}
              </Row>
              <Row gutter={12}>
                <Col span={8}><Form.Item name="tollsCents" label="Péages aller"><EuroInput /></Form.Item></Col>
                {mode !== 'TAUX_MOYEN' && <Col span={8}><Form.Item name="returnTollsCents" label="Péages retour" extra="Vide : comme l’aller"><EuroInput /></Form.Item></Col>}
                <Col span={8}><Form.Item name="extraFeesCents" label="Frais spécifiques"><EuroInput /></Form.Item></Col>
              </Row>
              {mode === 'CHARGE' && (
                <Row gutter={12}>
                  <Col span={8}><Form.Item name="shareBasis" label="Répartition"><Segmented block options={[{ value: 'KM', label: 'Km' }, { value: 'DAYS', label: 'Jours' }]} /></Form.Item></Col>
                  {(values?.shareBasis ?? 'KM') === 'KM'
                    ? <Col span={8}><Form.Item name="otherKm" label="Km de l’autre mission" extra="Vide : comme le retour"><IntInput suffix="km" /></Form.Item></Col>
                    : <Col span={8}><Form.Item name="otherDays" label="Jours de l’autre mission" extra="Vide : comme le retour"><IntInput suffix="j" /></Form.Item></Col>}
                </Row>
              )}
              <Row gutter={12}>
                <Col span={12}><Form.Item name="priceCents" label="Prix proposé au client (HT)"><EuroInput /></Form.Item></Col>
                <Col span={12}><Form.Item name="fuelPriceTtcMc" label="Prix du gazole de ma carte" extra="Vide : prix de référence"><McInput suffix="€/L" /></Form.Item></Col>
              </Row>
            </Form>
          </Section>
        </Col>
        <Col xs={24} xl={13}>
          {payload === null && <Alert type="info" showIcon title="Choisissez un camion, un conducteur et les km de l’aller : le prix de revient s’affiche aussitôt." />}
          {compute.isError && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title={compute.error.message} />}
          {payload !== null && !compute.data && !compute.isError && <Skeleton active paragraph={{ rows: 8 }} />}
          {compute.data && (
            <Result data={compute.data} refreshing={compute.isFetching}
              actions={<Button icon={<Save />} onClick={() => setSaving(true)}>Enregistrer ce calcul</Button>} />
          )}
        </Col>
      </Row>
      <FormModal title="Enregistrer ce calcul" open={saving} onClose={() => setSaving(false)} pending={pending} okText="Enregistrer"
        onSubmit={(v: { label?: string }) => run(() => api.post('/cost/calculations', { ...payload, label: v.label || undefined }), 'Calcul enregistré')}>
        <p className="muted">Le calcul est figé avec les taux {compute.data?.settingsYear} et le prix du gazole d’aujourd’hui : il ne changera plus.</p>
        <Form.Item name="label" label="Nom (facultatif)"><Input placeholder="Villefranche-sur-Saône → Paris, client X" maxLength={120} /></Form.Item>
      </FormModal>
      <Saved onReopen={(input) => form.setFieldsValue({ ...input, returnMode: input.returnMode })} />
    </>
  );
}

// ---------- Résultat ----------
function Result({ data, refreshing, actions, frozen }: { data: TripComputation; refreshing?: boolean; actions?: React.ReactNode; frozen?: boolean }) {
  const { trip, rates, fuel } = data;
  const mode = MODES[trip.mode];
  const lines: { label: string; detail: string; key: keyof CostParts }[] = [
    { label: `${TERMS.ck} : ${TERMS.ckContent}`, detail: `${km(trip.total.km)} × ${perKm(rates.ckMc)}`, key: 'ckCents' },
    { label: 'Conducteur (CC)', detail: `${trip.total.days} j × ${eur(rates.ccCentsPerDay)}`, key: 'ccCents' },
    { label: 'Véhicules (CJ)', detail: `${trip.total.days} j × ${eur(rates.cjCentsPerDay)}`, key: 'cjCents' },
    { label: 'Péages', detail: '', key: 'tollsCents' },
    { label: 'Frais spécifiques', detail: '', key: 'feesCents' },
  ];
  const stale = fuel.day !== null && (fuel.ageDays ?? 0) > 1;
  return (
    <div style={{ opacity: refreshing ? 0.6 : 1, transition: 'opacity 150ms' }}>
      <Section title="Prix de revient" extra={<Flex gap="small" align="center">{data.toVerify && <VerifyYearBadge year={data.settingsYear} />}{actions}</Flex>}>
        <Flex gap="large" wrap align="baseline" style={{ marginBottom: 8 }}>
          <div><div className="muted">{mode.total}</div><strong className="cost-big">{eur(trip.total.totalCents)}</strong></div>
          <div><div className="muted">Aller seul</div><strong className="cost-medium">{eur(trip.outbound.totalCents)}</strong></div>
          {trip.otherMissionCents !== null && <div><div className="muted">Part de l’autre mission</div><strong className="cost-medium">{eur(trip.otherMissionCents)}</strong></div>}
        </Flex>
        <p className="muted" style={{ marginBottom: 12 }}>
          {km(trip.total.km)} parcourus{trip.emptyKm > 0 && trip.mode === 'TAUX_MOYEN' ? ` dont ${km(trip.emptyKm)} à vide en moyenne` : ''}, {trip.total.days} jour{trip.total.days > 1 ? 's' : ''}
          {trip.costPerKmMc !== null && <> · {TERMS.full.toLowerCase()} parcouru, péages et frais compris : {perKm(trip.costPerKmMc)}</>}
        </p>
        <Table<(typeof lines)[number]>
          size="small" rowKey="key" pagination={false} dataSource={lines}
          columns={[
            { title: 'Poste', render: (_, l) => <>{l.label}{l.detail && <div className="muted">{l.detail}</div>}</> },
            { title: 'Aller seul', align: 'right', render: (_, l) => eur(trip.outbound[l.key]) },
            { title: mode.total, align: 'right', render: (_, l) => eur(trip.total[l.key]) },
          ]}
          summary={() => (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0}><strong>Total</strong></Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="right"><strong>{eur(trip.outbound.totalCents)}</strong></Table.Summary.Cell>
              <Table.Summary.Cell index={2} align="right"><strong>{eur(trip.total.totalCents)}</strong></Table.Summary.Cell>
            </Table.Summary.Row>
          )}
        />
        {trip.mode === 'CHARGE' && <p className="muted" style={{ marginTop: 8 }}>Coût de l’aller-retour entier : {eur(trip.fullRoundTrip.totalCents)}.</p>}
      </Section>

      {trip.priceCents !== null && trip.marginCents !== null && (
        <Section title="Marge">
          <Flex gap="large" wrap align="center">
            <div><div className="muted">Prix proposé</div><strong className="cost-medium">{eur(trip.priceCents)}</strong></div>
            <div><div className="muted">Marge</div><strong className="cost-medium">{eur(trip.marginCents)} · {pct2(trip.marginPercent)}</strong></div>
            {trip.marginLevel === 'NEGATIVE' && <StatusTag tone="red">Vendu à perte</StatusTag>}
            {trip.marginLevel === 'LOW' && <StatusTag tone="gold">Marge sous le seuil d’alerte</StatusTag>}
            {trip.marginLevel === 'OK' && <StatusTag tone="green">Marge correcte</StatusTag>}
          </Flex>
        </Section>
      )}

      <Section title="Seuil de rentabilité et hypothèses">
        <Descriptions size="small" column={1} items={[
          ...(trip.breakEvenPerLoadedKmMc !== null ? [{ label: 'Seuil de rentabilité', children: <><strong>{perKm(trip.breakEvenPerLoadedKmMc)}</strong> <span className="muted">({TERMS.full.toLowerCase()} en charge, péages et frais compris)</span></> }] : []),
          { label: 'Gazole', children: <>{perLitre(fuel.ttcMc).replace('/L', ' TTC/L')} → {perLitre(fuel.net.netMc)} de prix net du litre{' '}
            {stale ? <StatusTag tone="gold">prix du {dayFr(fuel.day)}</StatusTag> : fuel.source === 'OVERRIDE' ? <span className="muted">(prix saisi)</span> : fuel.day ? <span className="muted">(du {dayFr(fuel.day)})</span> : <span className="muted">(prix de la carte)</span>}</> },
          { label: 'Conducteur', children: <>{data.driver.name} · {eur(rates.ccCentsPerDay)} par jour{data.driver.reductionsMissing && <p style={{ margin: '4px 0 0' }}><StatusTag tone="gold" icon={Info}>{REDUCTIONS_NOTE}</StatusTag></p>}</> },
          { label: 'Véhicules', children: `${data.truck.code}${data.trailer ? ` + ${data.trailer.code}` : ''} · ${eur(rates.cjCentsPerDay)} par jour` },
          { label: 'Paramètres', children: `${data.settingsYear}${frozen ? ' (figés à l’enregistrement)' : ''}` },
        ]} />
        {data.warnings.map((w) => <p key={w} style={{ marginTop: 8 }}><StatusTag tone="gold">{w}</StatusTag></p>)}
      </Section>
    </div>
  );
}

// ---------- Calculs enregistrés ----------
function Saved({ onReopen }: { onReopen: (input: TripInput) => void }) {
  const query = useApi<CalculationRow[]>('/cost/calculations', { params: { limit: 20 } });
  const [opened, setOpened] = useState<string | null>(null);
  const { run } = useAction();
  const confirm = useConfirm();
  const detail = useApi<Calculation>(`/cost/calculations/${opened}`, { enabled: opened !== null });

  return (
    <>
      <Section title="Calculs enregistrés">
        <p className="muted">Un calcul enregistré est figé : il garde les taux et le prix du gazole du jour, même si les paramètres changent ensuite.</p>
        <DataTable<CalculationRow>
          query={query} items={query.data} empty="Aucun calcul enregistré."
          columns={[
            { title: 'Trajet', render: (_, c) => <><strong>{c.label ?? `${c.origin} → ${c.destination}`}</strong><div className="muted">{c.label ? `${c.origin} → ${c.destination} · ` : ''}{MODES[c.returnMode].label}</div></> },
            { title: 'Enregistré', dataIndex: 'createdAt', render: (d: string) => dateTime(d) },
            { title: 'Prix de revient', dataIndex: 'totalCostCents', align: 'right', render: eur },
            { title: 'Prix', dataIndex: 'priceCents', align: 'right', render: (p: number | null) => eur(p) },
            { title: 'Marge', dataIndex: 'marginCents', align: 'right', render: (m: number | null) => (m === null ? '-' : <StatusTag tone={m < 0 ? 'red' : 'neutral'}>{eur(m)}</StatusTag>) },
            {
              title: '', align: 'right',
              render: (_, c) => (
                <RowActions menu={[{
                  key: 'delete', label: 'Supprimer ce calcul', icon: <Trash2 />, danger: true,
                  onClick: () => confirm('Supprimer ce calcul ?', 'Il disparaît de la liste.', () => run(() => api.delete(`/cost/calculations/${c.id}`), 'Calcul supprimé'), true),
                }]}>
                  <Button size="small" icon={<Eye />} onClick={() => setOpened(c.id)}>Voir</Button>
                </RowActions>
              ),
            },
          ]}
        />
      </Section>
      <Drawer title="Calcul enregistré" size="min(900px, 95vw)" open={opened !== null} onClose={() => setOpened(null)} destroyOnHidden>
        <Loaded query={detail}>{(calc) => (
          <>
            <Alert type="info" showIcon style={{ marginBottom: 16 }}
              title={`Calcul figé le ${dateTime(calc.createdAt)} : taux ${calc.settingsYear}, gazole ${perLitre(calc.fuelPriceTtcMc).replace('/L', ' TTC/L')}${calc.fuelPriceDay ? ` du ${dayFr(calc.fuelPriceDay)}` : ''}.`}
              action={<Button size="small" icon={<RotateCcw />} onClick={() => { onReopen(calc.input); setOpened(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Recalculer avec les taux actuels</Button>} />
            <Result data={calc.result} frozen />
          </>
        )}</Loaded>
      </Drawer>
    </>
  );
}
