// Commerce › Résultat de gestion (estimé) : chiffre d'affaires, coûts estimés et résultat d'une période.
// Outil de gestion : il ne remplace pas la comptabilité officielle (la mention reste affichée).
import { Alert, Button, Flex } from 'antd';
import { Banknote, ChevronLeft, Pencil, ChevronRight, Euro, HandCoins, Inbox, Receipt, TrendingDown, TrendingUp, Truck, Wrench } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApi } from '../api';
import FigureTile from '../components/FigureTile';
import { TransportModal } from '../components/Transport';
import ProfitCharts from './ProfitCharts';
import ProfitGaps from './ProfitGaps';
import { Chips, DataTable, Loaded, ObjectCell, PageHeader, PageTabs, Section, StatusTag } from '../components/ui';
import { eur, pct2 } from '../cost/format';
import { day } from '../format';
import type { LucideIcon } from 'lucide-react';
import { RED_TEXT, type Tone } from '../tokens';
import type { PendingMission, ProfitLevel, ProfitMissionRow, ProfitPeriod, ProfitTransport, Profitability } from '../types';

const PERIODS: { value: ProfitPeriod; label: string }[] = [
  { value: 'day', label: 'Jour' },
  { value: 'week', label: 'Semaine' },
  { value: 'month', label: 'Mois' },
  { value: 'year', label: 'Année' },
];

/** Le jour de départ de la période voisine : l'API accepte n'importe quel jour de la période demandée. */
function neighbour(kind: ProfitPeriod, from: string, direction: 1 | -1): string {
  const d = new Date(`${from}T00:00:00Z`);
  if (kind === 'day') d.setUTCDate(d.getUTCDate() + direction);
  else if (kind === 'week') d.setUTCDate(d.getUTCDate() + 7 * direction);
  else if (kind === 'month') d.setUTCMonth(d.getUTCMonth() + direction, 1);
  else d.setUTCFullYear(d.getUTCFullYear() + direction, 0, 1);
  return d.toISOString().slice(0, 10);
}

/** Montants des tuiles : à l'euro près, pour qu'un résultat à six chiffres tienne dans la tuile. */
const eur0 = (cents: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(cents / 100);

const LEVEL: Record<NonNullable<ProfitLevel>, { tone: Tone; label: string }> = {
  NEGATIVE: { tone: 'red', label: 'En perte' },
  LOW: { tone: 'gold', label: 'Marge faible' },
  OK: { tone: 'green', label: 'Positif' },
};
/** Résultat toujours dit trois fois : couleur, icône et texte. */
const LevelTag = ({ level }: { level: ProfitLevel }) => (level ? <StatusTag tone={LEVEL[level].tone}>{LEVEL[level].label}</StatusTag> : null);
/** Montant du résultat, avec son pourcentage dessous : lisible même dans une colonne étroite. */
const Result = ({ cents, percent }: { cents: number; percent: number | null }) => (
  <span style={{ display: 'inline-grid', justifyItems: 'end' }}>
    <strong style={{ color: cents < 0 ? RED_TEXT : undefined }}>{eur(cents)}</strong>
    {percent !== null && <span className="muted">{pct2(percent)}</span>}
  </span>
);

export default function ProfitabilityPage() {
  const [search, setSearch] = useSearchParams();
  const period = (search.get('periode') ?? 'month') as ProfitPeriod;
  const date = search.get('date') ?? undefined;
  const query = useApi<Profitability>('/profitability', { params: { period, date } });
  const go = (next: Record<string, string | undefined>) =>
    setSearch((current) => {
      const params = new URLSearchParams(current);
      for (const [key, value] of Object.entries(next)) if (value) params.set(key, value); else params.delete(key);
      return params;
    }, { replace: true });

  return (
    <>
      <PageHeader title="Résultat de gestion (estimé)" subtitle={query.data ? `${query.data.period.label} · ${query.data.missionCount} mission${query.data.missionCount > 1 ? 's' : ''} facturée${query.data.missionCount > 1 ? 's' : ''}` : 'Ce que la période rapporte, une fois les coûts estimés retirés.'} />
      <Alert type="info" showIcon style={{ marginBottom: 16 }} title="Outil de gestion, ne remplace pas la comptabilité officielle." description="Tous les montants sont hors taxes. Carburant et péages : estimés ; le relevé de carte carburant les remplacera." />
      <Flex gap="small" align="center" wrap style={{ marginBottom: 16 }}>
        <Chips label="Période" value={period} options={PERIODS} onChange={(value) => go({ periode: value, date: undefined })} />
        <Button icon={<ChevronLeft />} aria-label="Période précédente" disabled={!query.data} onClick={() => query.data && go({ date: neighbour(period, query.data.period.from, -1) })} />
        <strong style={{ minWidth: 190, textAlign: 'center' }}>{query.data?.period.label ?? '…'}</strong>
        <Button icon={<ChevronRight />} aria-label="Période suivante" disabled={!query.data} onClick={() => query.data && go({ date: neighbour(period, query.data.period.from, 1) })} />
        <Button type="link" onClick={() => go({ date: undefined })}>Aujourd’hui</Button>
      </Flex>
      <Loaded query={query}>{(data) => <Content data={data} />}</Loaded>
    </>
  );
}

function Content({ data }: { data: Profitability }) {
  const { costs, cash } = data;
  const negative = data.resultCents < 0;
  return (
    <>
      {data.toVerify && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Les taux de coûts sont encore à valider avec un professionnel du chiffre : les coûts restent des estimations." />}
      <ProfitGaps data={data} />
      <div className="figures">
        <FigureTile icon={<Euro />} tone="blue" title="Chiffre d’affaires HT" value={eur0(data.revenueCents)} note={`Facturé ${eur(data.invoicedCents)} − avoirs ${eur(data.creditedCents)}`} />
        <FigureTile icon={<Receipt />} tone="neutral" title="Coûts estimés" value={eur0(costs.totalCents)} note="Détail ci-dessous" />
        <FigureTile icon={negative ? <TrendingDown /> : <TrendingUp />} tone={negative ? 'red' : data.level === 'LOW' ? 'gold' : 'green'} title="Résultat" value={eur0(data.resultCents)} note={<Flex gap={8} align="center" wrap>{data.resultPercent !== null && <span>{pct2(data.resultPercent)} du chiffre d’affaires</span>}<LevelTag level={data.level} /></Flex>} />
        <FigureTile icon={<Banknote />} tone="neutral" title="Encaissé HT" value={eur0(cash.collectedCents)} note={`Reste à encaisser : ${eur(cash.outstandingCents)}`} />
      </div>

      <Section title="D’où viennent les coûts">
        <DataTable<{ id: string; icon: LucideIcon; label: string; detail: string; cents: number }>
          items={[
            { id: 'missions', icon: Receipt, label: 'Missions facturées', detail: `${data.missionCount} mission${data.missionCount > 1 ? 's' : ''}, au prix de revient estimé (gazole du jour de la mission, km réels sinon prévus, retour compté)`, cents: costs.missionsCents },
            { id: 'maintenance', icon: Wrench, label: 'Entretien réel', detail: `Interventions clôturées dans la période : leur coût remplace l’entretien estimé, jamais en plus.${costs.maintenanceCents ? ' Le remplacement porte sur toute la période affichée : le total du mois peut donc différer un peu de la somme de ses jours. Retenez celui du mois.' : ''}`, cents: costs.maintenanceCents },
            { id: 'expenses', icon: Banknote, label: 'Frais réels', detail: `Parking et autres notes de frais validées, en HT (carburant, péages, repas et hébergement, ${eur(data.includedExpensesCents)}, sont déjà dans l’estimation)`, cents: costs.expensesCents },
            { id: 'charges', icon: HandCoins, label: 'Charges de la société', detail: `Seulement les natures qui ne sont pas dans les frais de structure, en HT. ${data.includedChargesCents ? `${eur(data.includedChargesCents)} de charges déjà comprises dans les frais de structure ne sont pas recomptées.` : 'Les autres ne sont jamais comptées deux fois.'}`, cents: costs.chargesCents },
            { id: 'idle', icon: Truck, label: 'Coût des camions à l’arrêt', detail: `${data.idle.days} jour${data.idle.days > 1 ? 's' : ''} sans mission ni service sur ${data.idle.workingDays} jour${data.idle.workingDays > 1 ? 's' : ''} ouvré${data.idle.workingDays > 1 ? 's' : ''} (depuis le début de l’activité enregistrée) : un camion coûte même à l’arrêt`, cents: costs.idleCents },
          ]}
          columns={[
            { title: 'Poste', render: (_, row) => <ObjectCell icon={row.icon} title={row.label} detail={row.detail} /> },
            { title: 'Montant', align: 'right', render: (_, row) => <span style={{ whiteSpace: 'nowrap' }}>{eur(row.cents)}</span> },
          ]}
          scroll={{}}
        />
        <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>
          Les coûts fixes (loyer ou amortissement, assurance, conducteur) sont répartis sur les jours travaillés : chaque mission porte les jours qu’elle a mobilisés,
          les jours ouvrés sans activité sont comptés à part. Le chiffre d’affaires est celui des factures émises dans la période ; l’encaissé suit les règlements reçus.
        </p>
      </Section>

      <ProfitCharts data={data} />

      <PageTabs
        style={{ marginTop: 24 }}
        items={[
          { key: 'camion', label: 'Par camion', children: <ByTruck data={data} /> },
          { key: 'client', label: 'Par client', children: <ByClient data={data} /> },
          { key: 'mission', label: 'Par mission', children: <ByMission rows={data.byMission} /> },
        ]}
      />
      <NotInvoiced data={data} />
    </>
  );
}

function ByTruck({ data }: { data: Profitability }) {
  return (
    <DataTable<Profitability['byTruck'][number] & { id: string }>
      items={data.byTruck.map((t) => ({ ...t, id: t.truckId ?? 'autre' }))}
      empty="Aucune activité sur cette période."
      emptyIcon={Truck}
      columns={[
        { title: 'Camion', render: (_, t) => <ObjectCell icon={Truck} title={t.code} detail={t.plate ? `${t.plate} · ${t.missions} mission${t.missions > 1 ? 's' : ''}` : 'Chiffre d’affaires et charges sans camion'} /> },
        { title: 'Chiffre d’affaires HT', align: 'right', sorter: (a, b) => a.revenueCents - b.revenueCents, render: (_, t) => eur(t.revenueCents) },
        { title: 'Coûts missions', align: 'right', render: (_, t) => eur(t.missionCostCents) },
        { title: 'Entretien, frais, charges', align: 'right', render: (_, t) => eur(t.maintenanceCents + t.expensesCents + t.chargesCents) },
        { title: 'À l’arrêt', align: 'right', render: (_, t) => (t.idleDays ? <span style={{ display: 'inline-grid', justifyItems: 'end' }}>{eur(t.idleCents)}<span className="muted">{t.idleDays} j</span></span> : '-') },
        { title: 'Résultat', align: 'right', sorter: (a, b) => a.resultCents - b.resultCents, render: (_, t) => (t.truckId ? <Result cents={t.resultCents} percent={t.resultPercent} /> : '-') },
        { title: '', render: (_, t) => <LevelTag level={t.level} /> },
      ]}
    />
  );
}

function ByClient({ data }: { data: Profitability }) {
  return (
    <>
      <DataTable<Profitability['byClient'][number] & { id: string }>
        items={data.byClient.map((c) => ({ ...c, id: c.clientId }))}
        empty="Aucune facture émise sur cette période."
        emptyIcon={Inbox}
        columns={[
          { title: 'Client', render: (_, c) => <ObjectCell title={c.name} detail={c.unlinkedCents ? `dont ${eur(c.unlinkedCents)} sans mission rattachée` : undefined} /> },
          { title: 'Chiffre d’affaires HT', align: 'right', sorter: (a, b) => a.revenueCents - b.revenueCents, render: (_, c) => eur(c.revenueCents) },
          { title: 'Coût des missions', align: 'right', render: (_, c) => eur(c.costCents) },
          { title: 'Marge sur missions', align: 'right', sorter: (a, b) => a.resultCents - b.resultCents, render: (_, c) => <Result cents={c.resultCents} percent={c.resultPercent} /> },
          { title: '', render: (_, c) => <LevelTag level={c.level} /> },
        ]}
      />
      <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>Marge avant entretien réel, frais réels et camions à l’arrêt, qui ne se rattachent pas à un client.</p>
    </>
  );
}

const COST_STATUS: Record<ProfitMissionRow['costStatus'], string | null> = { OK: null, MISSING: 'Non chiffrée', EARLIER: 'Coût déjà compté' };

/** Bouton « Corriger le transport » : km, jours et péages prévus et réels d'une mission (la compta voit l'écart dans son résultat). */
function FixTransport({ mission }: { mission: { id: string; reference: string; transport: ProfitTransport } }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="small" icon={<Pencil />} onClick={() => setOpen(true)}>Transport</Button>
      {open && <TransportModal mission={{ id: mission.id, reference: mission.reference, ...mission.transport }} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Aller, puis le retour sur une ligne à part : le client comprend d'où vient le coût. */
function returnLine(m: ProfitMissionRow) {
  if (m.returnMode === 'CHARGE') return 'Retour chargé : coût réparti avec l’autre chargement';
  if (m.returnMode === 'TAUX_MOYEN') return `Retour à vide (taux moyen ${Math.round((m.returnRatePpm ?? 0) / 10_000)} %) : ${m.returnKm} km`;
  return `Retour à vide : ${m.returnKm} km`;
}
function TransportCell({ m }: { m: ProfitMissionRow }) {
  return (
    <div>
      <div>{m.km} km aller · {m.days} j{m.driverDays !== m.days && ` (conducteur : ${m.driverDays} j)`}<span className="muted"> · {m.basis === 'REEL' ? 'réel' : 'prévu'}</span></div>
      {m.transport.gpsPartialKm != null && <StatusTag tone="gold">Km à vérifier</StatusTag>}
      <div className="muted">{returnLine(m)}</div>
      {m.returnMode !== 'CHARGE' && <div className="muted">Total compté : {m.totalKm} km</div>}
    </div>
  );
}

/** Chargement groupé : la part de la mission dans le coût du trajet commun. */
const GroupShare = ({ group: g }: { group: NonNullable<ProfitMissionRow['group']> }) => (
  <span className="muted">
    {g.basis === 'EQUAL' ? `parts égales entre ${g.missions} missions` : `${g.sharePercent.toLocaleString('fr-FR')} % des mètres`} · {g.reference}, trajet à {eur(g.totalCostCents)}
  </span>
);

function ByMission({ rows }: { rows: ProfitMissionRow[] }) {
  return (
    <DataTable<ProfitMissionRow>
      items={rows}
      empty="Aucune mission facturée sur cette période."
      emptyIcon={Inbox}
      columns={[
        { title: 'Mission', render: (_, m) => <ObjectCell title={`${m.reference} · ${m.client}`} detail={`${m.route}${m.deliveredAt ? ` · livrée le ${day(m.deliveredAt)}` : ''}`} /> },
        { title: 'Camion', render: (_, m) => m.truck ?? '-' },
        { title: 'Transport', render: (_, m) => (m.costStatus === 'MISSING' ? '-' : <TransportCell m={m} />) },
        { title: 'Chiffre d’affaires HT', align: 'right', sorter: (a, b) => a.revenueCents - b.revenueCents, render: (_, m) => eur(m.revenueCents) },
        { title: 'Coût estimé', align: 'right', sorter: (a, b) => a.costCents - b.costCents, render: (_, m) => <span style={{ display: 'inline-grid', justifyItems: 'end' }}>{eur(m.costCents)}{m.group && m.costStatus === 'OK' && <GroupShare group={m.group} />}</span> },
        { title: 'Résultat', align: 'right', sorter: (a, b) => a.resultCents - b.resultCents, render: (_, m) => (m.costStatus === 'OK' ? <Result cents={m.resultCents} percent={m.resultPercent} /> : '-') },
        { title: '', render: (_, m) => (m.costStatus === 'OK' ? <LevelTag level={m.level} /> : <StatusTag tone="neutral">{COST_STATUS[m.costStatus]}</StatusTag>) },
        { title: '', align: 'right', render: (_, m) => <FixTransport mission={m} /> },
      ]}
    />
  );
}

function NotInvoiced({ data }: { data: Profitability }) {
  const { notInvoiced } = data;
  if (!notInvoiced.count) return null;
  return (
    <div style={{ marginTop: 24 }}>
    <Section title={`Livré mais pas encore facturé : ${notInvoiced.count} mission${notInvoiced.count > 1 ? 's' : ''}`}>
      <p className="muted" style={{ marginTop: 0 }}>
        Des coûts déjà engagés (estimés à {eur(notInvoiced.costCents)}) sans chiffre d’affaires pour l’instant : ils ne sont pas dans le résultat ci-dessus et y entreront à la facturation.
      </p>
      <DataTable<PendingMission>
        items={notInvoiced.missions}
        columns={[
          { title: 'Mission', render: (_, m) => <ObjectCell title={`${m.reference} · ${m.client}`} detail={`${m.route}${m.deliveredAt ? ` · livrée le ${day(m.deliveredAt)}` : ''}`} /> },
          { title: 'Coût estimé', align: 'right', render: (_, m) => (m.costStatus === 'OK' ? eur(m.costCents) : '-') },
          { title: '', render: (_, m) => (m.costStatus === 'MISSING' ? <StatusTag tone="neutral">Non chiffrée : {m.costNote}</StatusTag> : m.transport.gpsPartialKm != null ? <StatusTag tone="gold">Km à vérifier</StatusTag> : null) },
          { title: '', align: 'right', render: (_, m) => <FixTransport mission={m} /> },
        ]}
      />
      {notInvoiced.count > notInvoiced.shown && <p className="muted" style={{ marginBottom: 0 }}>Les {notInvoiced.shown} plus récentes sont affichées.</p>}
    </Section>
    </div>
  );
}
