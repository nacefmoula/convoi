import { TERMS } from './terms';
import { App, Button, Col, Descriptions, Flex, Form, Input, InputNumber, Row, Segmented, Select, Switch } from 'antd';
import { Copy, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, changed, emptyToNull, useAction, useApi } from '../api';
import { DataTable, EmptyState, FormModal, Loaded, RowActions, Section, StatusTag, required, useConfirm } from '../components/ui';
import { Disclaimer } from './Disclaimer';
import { EuroInput, IntInput, McInput, PercentInput, PmssInput } from './fields';
import { atMost, cleanZone, zoneRule } from '../limits';
import { dayFr, eur, pct, perLitre, zoneLabel } from './format';
import { ToVerifyBadge, VerifyYearBadge } from './ToVerify';
import { useChanges } from '../sending';
import type { Base, Contribution, CostSettings, FuelOverview, FuelRefreshResult, TravelRate, YearPack } from './types';

const BASES: Record<Base, string> = {
  TOTAL: 'Totalité du brut',
  PLAFONNEE_PMSS: 'Brut plafonné (PMSS)',
  TRANCHE_1: 'Tranche 1 (jusqu’à 1 PMSS)',
  TRANCHE_2: 'Tranche 2 (1 à 8 PMSS)',
  TRANCHES_1_2: 'Tranches 1 et 2 (jusqu’à 8 PMSS)',
};
const ceiling = (c: Contribution) => (c.ceilingPmssMilli ? `${c.ceilingPmssMilli / 1000} PMSS` : '-');

/** Paramètres › Prix de revient : année, entreprise, carburant, cotisations patronales, barème des frais de route. */
export default function SettingsPanel() {
  const years = useApi<{ years: CostSettings[] }>('/cost/settings');
  const [search, setSearch] = useSearchParams();
  return (
    <>
      <Disclaimer />
      <Loaded query={years}>
        {({ years: list }) => {
          const wanted = Number(search.get('annee'));
          const current = new Date().getFullYear();
          const year = list.find((y) => y.year === wanted)?.year ?? list.find((y) => y.year === current)?.year ?? list[0]?.year;
          const choose = (next: number) => setSearch((previous) => { previous.set('annee', String(next)); return previous; }, { replace: true });
          return <Year years={list.map((y) => y.year)} year={year} choose={choose} />;
        }}
      </Loaded>
    </>
  );
}

function Year({ years, year, choose }: { years: number[]; year?: number; choose: (year: number) => void }) {
  const [creating, setCreating] = useState(false);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const pack = useApi<YearPack>(`/cost/settings/${year}`, { enabled: year !== undefined });

  return (
    <>
      <Flex justify="space-between" align="center" wrap gap="small" style={{ marginBottom: 16 }}>
        <span className="muted">Paramètres de l’entreprise, carburant, cotisations patronales et frais de route, année par année.</span>
        <Flex gap="small" wrap>
        {year !== undefined && <Select aria-label="Année" value={year} onChange={choose} style={{ width: 110 }} options={years.map((y) => ({ value: y, label: y }))} />}
        {year !== undefined && (
          <Button icon={<Copy />} onClick={() => confirm(
            `Dupliquer ${year} pour ${year + 1} ?`,
            'Les paramètres, cotisations et le barème sont copiés vers l’année suivante, marqués « à vérifier ».',
            async () => { if (await run(() => api.post(`/cost/settings/${year}/duplicate`, {}), `Paramètres ${year + 1} créés`)) choose(year + 1); },
          )}>Dupliquer pour {year + 1}</Button>
        )}
        <Button type="primary" icon={<Plus />} onClick={() => setCreating(true)}>Nouvelle année</Button>
        </Flex>
      </Flex>
      {year === undefined && <EmptyState text="Aucun paramètre de prix de revient. Créez une première année." />}
      {year !== undefined && <Loaded query={pack}>{(data) => <Details key={year} pack={data} />}</Loaded>}
      <FormModal title="Nouvelle année" open={creating} onClose={() => setCreating(false)} pending={pending} okText="Créer" initialValues={{ year: new Date().getFullYear() + 1 }}
        onSubmit={async (values: { year: number; pmssMonthlyCents: number }) => {
          const ok = await run(() => api.put(`/cost/settings/${values.year}`, { pmssMonthlyCents: values.pmssMonthlyCents }), `Paramètres ${values.year} créés`);
          if (ok) choose(values.year);
          return ok;
        }}>
        <Form.Item name="year" label="Année" rules={required}><InputNumber min={2000} max={2100} precision={0} style={{ width: '100%' }} /></Form.Item>
        <Form.Item name="pmssMonthlyCents" label="Plafond mensuel de la Sécurité sociale (PMSS)" rules={[...required, ...atMost('pmssMonthlyCents')]}><EuroInput /></Form.Item>
      </FormModal>
    </>
  );
}

function Details({ pack }: { pack: YearPack }) {
  const { settings, contributions, travelRates } = pack;
  const unverified = settings.toVerify || contributions.some((c) => c.toVerify) || travelRates.some((r) => r.toVerify);
  return (
    <>
      {unverified && (
        <Flex align="center" gap="small" style={{ marginBottom: 16 }}>
          <VerifyYearBadge year={settings.year} />
          <span className="muted">Taux relevés, à valider avec un professionnel du chiffre. Cliquez pour tout valider, ou valider ligne par ligne ci-dessous.</span>
        </Flex>
      )}
      <Row gutter={16}>
        <Col xs={24} xl={12}><Company settings={settings} /></Col>
        <Col xs={24} xl={12}><Fuel settings={settings} /></Col>
      </Row>
      <Contributions year={settings.year} items={contributions} />
      <TravelRates items={travelRates} />
    </>
  );
}

type SettingsValues = Partial<CostSettings>;
const companyBody = (values: SettingsValues) => ({
  workedDays: values.workedDays, annualHours: values.annualHours, pmssMonthlyCents: values.pmssMonthlyCents, structureCostCents: values.structureCostCents ?? 0,
  emptyKmRatePpm: values.emptyKmRatePpm ?? 0, marginAlertPpm: values.marginAlertPpm ?? 0,
});
const fuelBody = (values: SettingsValues) => ({
  fuelMode: values.fuelMode, fuelZone: cleanZone(values.fuelZone), manualFuelPriceTtcMc: values.manualFuelPriceTtcMc ?? null, fuelVatRecoverable: !!values.fuelVatRecoverable,
  ticpeRefundCentsPerHl: values.ticpeRefundCentsPerHl ?? 0, fuelCardDiscountPpm: values.fuelCardDiscountPpm ?? 0,
});
/** Enregistre un des deux blocs de paramètres : seulement ce qui y a changé. */
function useSaveSettings(settings: CostSettings, toBody: (values: SettingsValues) => object, success: string, run: ReturnType<typeof useAction>['run']) {
  const changes = useChanges(toBody(settings));
  return async (values: SettingsValues) => {
    const body = toBody(values);
    if (await run(() => api.put(`/cost/settings/${settings.year}`, changes.of(body)), success)) changes.saved(body);
  };
}

// ---------- Entreprise ----------
function Company({ settings }: { settings: CostSettings }) {
  const { run, pending } = useAction();
  const save = useSaveSettings(settings, companyBody, 'Paramètres enregistrés', run);
  return (
    <Section title="Entreprise" extra={settings.toVerify && <ToVerifyBadge what="les paramètres de l’entreprise" onValidate={() => run(() => api.put(`/cost/settings/${settings.year}`, { toVerify: false }), 'Paramètres marqués comme vérifiés')} />}>
      <Form layout="vertical" validateTrigger="onBlur" initialValues={settings} onFinish={(values: Partial<CostSettings>) => void save(values)}>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="workedDays" label="Jours travaillés par an" rules={required}><IntInput min={1} max={366} suffix="jours" /></Form.Item></Col>
          <Col span={12}><Form.Item name="annualHours" label="Heures par an" rules={[...required, ...atMost('annualHours')]}><IntInput min={1} suffix="h" /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="pmssMonthlyCents" label="Plafond mensuel Sécurité sociale (PMSS)" rules={[...required, ...atMost('pmssMonthlyCents')]}><EuroInput /></Form.Item></Col>
          <Col span={12}><Form.Item name="structureCostCents" label="Frais de structure par an" rules={atMost('structureCostCents')} extra="Répartis sur les camions actifs"><EuroInput /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="emptyKmRatePpm" label="Km à vide moyens" extra="Part des km totaux (mode « taux moyen »)"><PercentInput max={999_999} /></Form.Item></Col>
          <Col span={12}><Form.Item name="marginAlertPpm" label="Seuil d’alerte de marge" extra="Orange sous ce seuil, rouge si négative"><PercentInput max={1_000_000} /></Form.Item></Col>
        </Row>
        <Flex justify="end"><Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button></Flex>
      </Form>
    </Section>
  );
}

// ---------- Carburant ----------
function Fuel({ settings }: { settings: CostSettings }) {
  const { run, pending } = useAction();
  const [adding, setAdding] = useState(false);
  const fuel = useApi<FuelOverview>('/cost/fuel');
  const { message } = App.useApp();
  /** Relevé sur le site officiel. Jamais bloquant : si la source ne répond pas, le dernier prix reste utilisé. */
  const refresh = () => void run(async () => {
    const result = await api.post<FuelRefreshResult>('/cost/fuel/refresh');
    if (result.ok) void message.success('Prix du gazole actualisé');
    else void message.warning(`Relevé impossible (${result.results.find((r) => !r.ok)?.error ?? 'source indisponible'}) : le dernier prix enregistré reste utilisé.`, 8);
  });
  const save = useSaveSettings(settings, fuelBody, 'Carburant enregistré', run);
  return (
    <Section title="Carburant (gazole)" extra={<Flex gap={8}>
      <Button size="small" icon={<RefreshCw size={14} />} loading={pending} onClick={refresh}>Actualiser</Button>
      <Button size="small" onClick={() => setAdding(true)}>Saisir un prix</Button>
    </Flex>}>
      <Loaded query={fuel}>
        {({ current, history, national, lastRefresh }) => current ? (
          <Descriptions size="small" column={1} bordered style={{ marginBottom: 16 }} items={[
            {
              label: 'Prix utilisé',
              children: <>
                <strong>{perLitre(current.ttcMc).replace('/L', ' TTC/L')}</strong>{' '}
                {current.day && (current.ageDays ?? 0) > 1
                  ? <StatusTag tone="gold">prix du {dayFr(current.day)}</StatusTag>
                  : <span className="muted">{current.day ? `du ${dayFr(current.day)}` : 'prix de la carte (paramètres)'}</span>}
              </>,
            },
            { label: TERMS.litre, children: <strong>{perLitre(current.net.netMc)}</strong> },
            { label: 'Détail', children: `HT ${perLitre(current.net.htMc)} − remise ${perLitre(current.net.discountMc)} − TICPE ${perLitre(current.net.ticpeRefundMc)}` },
            { label: 'Zone', children: current.zone ? `${zoneLabel(current.zone)}${current.stationCount ? ` · ${current.stationCount} stations` : ''}` : '-' },
            ...(national ? [{ label: 'Moyenne nationale', children: `${perLitre(national.priceTtcMc)} TTC · ${national.stationCount} stations · ${dayFr(national.day)}` }] : []),
            {
              label: 'Dernier relevé en ligne',
              children: !lastRefresh
                ? <span className="muted">Aucun pour l’instant (un relevé est fait chaque jour).</span>
                : lastRefresh.ok
                  ? <span className="muted">Réussi à {new Date(lastRefresh.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}. Source : data.economie.gouv.fr</span>
                  : <StatusTag tone="gold">Échec : {lastRefresh.error}. Dernier prix conservé.</StatusTag>,
            },
            ...(history.length > 1 ? [{ label: 'Historique', children: history.slice(0, 5).map((h) => `${dayFr(h.day)} : ${perLitre(h.priceTtcMc)}`).join(' · ') }] : []),
          ]} />
        ) : <p className="muted">Aucun prix du gazole enregistré : saisissez celui de votre carte carburant.</p>}
      </Loaded>
      <Form layout="vertical" validateTrigger="onBlur" initialValues={settings} onFinish={(values: Partial<CostSettings>) => void save(values)}>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="fuelMode" label="Prix de référence"><Segmented block options={[{ value: 'LIVE', label: 'Dernier prix relevé' }, { value: 'MANUAL', label: 'Prix de ma carte' }]} /></Form.Item></Col>
          <Col span={12}><Form.Item name="manualFuelPriceTtcMc" label="Prix de la carte (TTC par litre)" rules={atMost('manualFuelPriceTtcMc')} extra="Prix de repli si aucun prix n’est relevé"><McInput suffix="€/L" /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col span={8}><Form.Item name="fuelZone" label="Départements" rules={[...required, zoneRule(false)]} extra="Séparés par des virgules"><Input maxLength={60} /></Form.Item></Col>
          <Col span={8}><Form.Item name="ticpeRefundCentsPerHl" label="Remboursement TICPE" rules={atMost('ticpeRefundCentsPerHl')} extra="À vérifier"><EuroInput suffix="€/hl" /></Form.Item></Col>
          <Col span={8}><Form.Item name="fuelCardDiscountPpm" label="Remise carte"><PercentInput max={1_000_000} /></Form.Item></Col>
        </Row>
        <Form.Item name="fuelVatRecoverable" label="TVA sur le carburant récupérable" valuePropName="checked"><Switch /></Form.Item>
        <Flex justify="end"><Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button></Flex>
      </Form>
      <FormModal title="Saisir un prix du gazole" open={adding} onClose={() => setAdding(false)} pending={pending} okText="Enregistrer" initialValues={{ zone: settings.fuelZone }}
        onSubmit={(values: { priceTtcMc: number; zone: string }) => run(() => api.post('/cost/fuel', { priceTtcMc: values.priceTtcMc, zone: cleanZone(values.zone) || undefined }), 'Prix enregistré')}>
        <Form.Item name="priceTtcMc" label="Prix TTC par litre (carte carburant)" rules={[...required, ...atMost('priceTtcMc')]}><McInput min={0.01} suffix="€/L" /></Form.Item>
        <Form.Item name="zone" label="Zone" rules={[zoneRule(true)]} extra="Départements séparés par des virgules, ou FR pour la moyenne nationale"><Input maxLength={60} /></Form.Item>
      </FormModal>
    </Section>
  );
}

// ---------- Cotisations patronales ----------
function Contributions({ year, items }: { year: number; items: Contribution[] }) {
  const [editing, setEditing] = useState<Contribution | 'new' | null>(null);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const row = editing === 'new' ? undefined : editing ?? undefined;
  return (
    <Section title="Cotisations patronales" extra={<Button size="small" icon={<Plus />} onClick={() => setEditing('new')}>Ajouter</Button>}>
      <DataTable<Contribution>
        items={items}
        empty="Aucune cotisation pour cette année."
        columns={[
          { title: 'Cotisation', dataIndex: 'label', render: (label: string) => <strong>{label}</strong> },
          { title: 'Assiette', dataIndex: 'base', render: (b: Base, c) => <>{BASES[b]}{c.onlyAbovePmss && <div className="muted">si brut &gt; PMSS</div>}</> },
          { title: 'Plafond', render: (_, c) => ceiling(c) },
          { title: 'Taux employeur', align: 'right', render: (_, c) => (c.useDriverAtmpRate ? <span className="muted">fiche conducteur</span> : pct(c.ratePpm)) },
          { title: 'Source', dataIndex: 'source', render: (s: string | null) => <span className="muted">{s ?? '-'}</span> },
          {
            title: 'Vérification',
            render: (_, c) => c.toVerify && <ToVerifyBadge what={`le taux « ${c.label} »`} onValidate={() => run(() => api.put(`/cost/contributions/${c.id}`, { toVerify: false }), 'Taux marqué comme vérifié')} />,
          },
          {
            title: '',
            render: (_, c) => (
              <RowActions>
                <Button size="small" type="text" icon={<Pencil />} aria-label={`Modifier ${c.label}`} onClick={() => setEditing(c)} />
                <Button size="small" type="text" danger icon={<Trash2 />} aria-label={`Supprimer ${c.label}`}
                  onClick={() => confirm(`Supprimer « ${c.label} » ?`, 'Cette cotisation ne sera plus comptée dans le coût employeur de cette année.', () => run(() => api.delete(`/cost/contributions/${c.id}`), 'Cotisation supprimée'), true)} />
              </RowActions>
            ),
          },
        ]}
      />
      <FormModal title={row ? `Modifier « ${row.label} »` : 'Nouvelle cotisation'} open={editing !== null} onClose={() => setEditing(null)} pending={pending} width={560}
        initialValues={row ?? { base: 'TOTAL', ratePpm: 0, onlyAbovePmss: false, useDriverAtmpRate: false, toVerify: true, sortOrder: items.length }}
        onSubmit={(values: Contribution, opened) => {
          const body = emptyToNull({ ...values, source: values.source ?? '', ceilingPmssMilli: values.ceilingPmssMilli ?? null });
          return row
            ? run(() => api.put(`/cost/contributions/${row.id}`, changed(opened, values)), 'Cotisation enregistrée')
            : run(() => api.post('/cost/contributions', { ...body, year }), 'Cotisation ajoutée');
        }}>
        {!row && <Form.Item name="code" label="Code" normalize={(value: string) => value.toUpperCase().replace(/[^A-Z0-9_]+/g, '_')} rules={[...required, { min: 2, message: '2 caractères au moins' }]} extra="Nom court sans accent, par exemple PREVOYANCE"><Input maxLength={40} /></Form.Item>}
        <Form.Item name="label" label="Libellé" rules={required}><Input maxLength={100} /></Form.Item>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="ratePpm" label="Taux employeur"><PercentInput max={1_000_000} /></Form.Item></Col>
          <Col span={12}><Form.Item name="ceilingPmssMilli" label="Plafond" rules={atMost('ceilingPmssMilli')} extra="Vide : celui de l’assiette"><PmssInput min={0.001} /></Form.Item></Col>
        </Row>
        <Form.Item name="base" label="Assiette"><Select options={Object.entries(BASES).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Form.Item name="onlyAbovePmss" label="Seulement si le brut dépasse le PMSS" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="useDriverAtmpRate" label="Le taux est celui de la fiche du conducteur (AT/MP)" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="source" label="Source"><Input maxLength={200} placeholder="relevé, bulletin, URSSAF..." /></Form.Item>
        <Form.Item name="toVerify" label="À vérifier" valuePropName="checked"><Switch /></Form.Item>
      </FormModal>
    </Section>
  );
}

// ---------- Barème des frais de route ----------
function TravelRates({ items }: { items: TravelRate[] }) {
  const [editing, setEditing] = useState<TravelRate | null>(null);
  const { run, pending } = useAction();
  return (
    <Section title="Frais de route (convention collective du transport routier, IDCC 16)">
      <DataTable<TravelRate>
        items={items}
        empty="Aucun tarif pour cette année."
        columns={[
          { title: 'Frais', dataIndex: 'label', render: (label: string) => <strong>{label}</strong> },
          { title: 'Montant', dataIndex: 'amountCents', align: 'right', render: eur },
          { title: 'Source', dataIndex: 'source', render: (s: string | null) => <span className="muted">{s ?? '-'}</span> },
          {
            title: 'Vérification',
            render: (_, r) => r.toVerify && <ToVerifyBadge what={`le tarif « ${r.label} »`} onValidate={() => run(() => api.put(`/cost/travel-rates/${r.id}`, { toVerify: false }), 'Tarif marqué comme vérifié')} />,
          },
          { title: '', render: (_, r) => <RowActions><Button size="small" type="text" icon={<Pencil />} aria-label={`Modifier ${r.label}`} onClick={() => setEditing(r)} /></RowActions> },
        ]}
      />
      <FormModal title={editing ? `Modifier « ${editing.label} »` : ''} open={editing !== null} onClose={() => setEditing(null)} pending={pending} initialValues={editing ?? undefined}
        onSubmit={(values: TravelRate, opened) => run(() => api.put(`/cost/travel-rates/${editing?.id}`, changed(opened, values)), 'Tarif enregistré')}>
        <Form.Item name="amountCents" label="Montant" rules={[...required, ...atMost('amountCents')]}><EuroInput /></Form.Item>
        <Form.Item name="source" label="Source"><Input maxLength={200} /></Form.Item>
        <Form.Item name="toVerify" label="À vérifier" valuePropName="checked"><Switch /></Form.Item>
      </FormModal>
    </Section>
  );
}
