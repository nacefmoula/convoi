import { Alert, Button, Descriptions, Flex, Table } from 'antd';
import { Eye, Info, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { DataTable, Loaded, RowActions, ScrollTable, Section, SidePanel, StatusTag, useConfirm } from '../components/ui';
import { dateTime } from '../format';
import { REDUCTIONS_NOTE } from './Disclaimer';
import { dayFr, eur, km, pct2, perKm, perLitre } from './format';
import { TERMS } from './terms';
import { VerifyYearBadge } from './ToVerify';
import type { Calculation, CalculationRow, CostParts, ReturnMode, TripComputation, TripInput } from './types';

export const MODES: Record<ReturnMode, { label: string; short: string; help: string; total: string }> = {
  VIDE: { label: 'Retour à vide', short: 'Payé par l’aller. Le plus prudent.', help: 'Le retour est entièrement compté dans le prix de l’aller : le plus prudent.', total: 'Aller + retour' },
  CHARGE: { label: 'Retour chargé', short: 'Partagé avec une autre mission.', help: 'Le retour est rattaché à une autre mission : le coût de l’aller-retour est réparti entre les deux, au prorata des km ou des jours.', total: 'Votre part de l’aller-retour' },
  TAUX_MOYEN: { label: 'Taux moyen', short: 'Votre moyenne de km à vide.', help: 'On ajoute les km à vide moyens de l’entreprise au lieu du retour réel : utile pour une grille tarifaire.', total: 'Aller + km à vide moyens' },
};

/** Détail d'un calcul : postes, marge, hypothèses. Dans le volet du calculateur et pour un calcul enregistré. */
export function TripDetail({ data, frozen }: { data: TripComputation; frozen?: boolean }) {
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
    <>
      <Section title="Prix de revient" extra={data.toVerify && <VerifyYearBadge year={data.settingsYear} />}>
        <Flex gap="large" wrap align="baseline" style={{ marginBottom: 8 }}>
          <div><div className="muted">{mode.total}</div><strong className="cost-big">{eur(trip.total.totalCents)}</strong></div>
          <div><div className="muted">Aller seul</div><strong className="cost-medium">{eur(trip.outbound.totalCents)}</strong></div>
          {trip.otherMissionCents !== null && <div><div className="muted">Part de l’autre mission</div><strong className="cost-medium">{eur(trip.otherMissionCents)}</strong></div>}
        </Flex>
        <p className="muted" style={{ marginBottom: 12 }}>
          {km(trip.total.km)} parcourus{trip.emptyKm > 0 && trip.mode === 'TAUX_MOYEN' ? ` dont ${km(trip.emptyKm)} à vide en moyenne` : ''}, {trip.total.days} jour{trip.total.days > 1 ? 's' : ''}
          {trip.costPerKmMc !== null && <> · {TERMS.full.toLowerCase()} parcouru, péages et frais compris : {perKm(trip.costPerKmMc)}</>}
        </p>
        <ScrollTable<(typeof lines)[number]>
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
    </>
  );
}

// ---------- Calculs enregistrés ----------
export function Saved({ onReopen }: { onReopen: (input: TripInput) => void }) {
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
      <SidePanel title="Calcul enregistré" size="min(900px, 95vw)" open={opened !== null} onClose={() => setOpened(null)} destroyOnHidden>
        <Loaded query={detail}>{(calc) => (
          <>
            <Alert type="info" showIcon style={{ marginBottom: 16 }}
              title={`Calcul figé le ${dateTime(calc.createdAt)} : taux ${calc.settingsYear}, gazole ${perLitre(calc.fuelPriceTtcMc).replace('/L', ' TTC/L')}${calc.fuelPriceDay ? ` du ${dayFr(calc.fuelPriceDay)}` : ''}.`}
              action={<Button size="small" icon={<RotateCcw />} onClick={() => { onReopen(calc.input); setOpened(null); }}>Recalculer avec les taux actuels</Button>} />
            <TripDetail data={calc.result} frozen />
          </>
        )}</Loaded>
      </SidePanel>
    </>
  );
}
