// Devis : lien d'une ligne avec un calcul de trajet, prix de revient et marge.
// Ces montants sont INTERNES : l'API ne les met jamais dans le PDF du client ni sur la facture.
import { Alert, Flex, Form, Select, Tooltip } from 'antd';
import { Lock } from 'lucide-react';
import { useApi } from '../api';
import { ScrollTable, Section, StatusTag } from '../components/ui';
import type { Line, MarginLevel, Quote, QuoteProfit } from '../types';
import { eur, pct2 } from './format';
import type { CalculationRow, CostSettings } from './types';

const INTERNAL_NOTE = 'Interne : le prix de revient n’apparaît jamais sur le PDF envoyé au client ni sur la facture.';

/** Badge « Interne » : un seul par bloc de rentabilité ; l'explication est dans l'info-bulle (souris ou clavier). */
const InternalTag = () => <Tooltip title={INTERNAL_NOTE}><StatusTag icon={Lock} tabIndex={0} aria-label={INTERNAL_NOTE}>Interne</StatusTag></Tooltip>;

/** Calculs enregistrés, proposés pour relier une ligne. */
export const useCalculationChoices = () => useApi<CalculationRow[]>('/cost/calculations', { params: { limit: 200 } });

/** Seuil d'alerte de marge des paramètres de l'année en cours (ou de la plus récente avant), en millionièmes. */
export function useMarginAlertPpm(): number {
  const years = useApi<{ years: CostSettings[] }>('/cost/settings').data?.years ?? [];
  const thisYear = new Date().getFullYear();
  return years.find((y) => y.year <= thisYear)?.marginAlertPpm ?? 0;
}

export function MarginTag({ level }: { level: MarginLevel }) {
  if (level === 'NEGATIVE') return <StatusTag tone="red">Vendu à perte</StatusTag>;
  if (level === 'LOW') return <StatusTag tone="gold">Marge sous le seuil</StatusTag>;
  return <StatusTag tone="green">Marge correcte</StatusTag>;
}

/** Même règle que le serveur (qui reste seul juge une fois le devis enregistré) : rouge si négative, orange sous le seuil. */
function profit(line: Partial<Line> | undefined, calc: CalculationRow | undefined, alertPpm: number): QuoteProfit | null {
  if (!calc) return null;
  const quantity = Number(line?.quantity ?? 0);
  const priceCents = Math.round(quantity * Number(line?.unitPriceHt ?? 0) * 100);
  const costCents = Math.round(calc.totalCostCents * quantity);
  return profitOf(costCents, priceCents, alertPpm);
}

function profitOf(costCents: number, priceCents: number, alertPpm: number): QuoteProfit {
  const marginCents = priceCents - costCents;
  const ppm = priceCents === 0 ? null : (marginCents * 1_000_000) / priceCents;
  const level: MarginLevel = marginCents < 0 ? 'NEGATIVE' : ppm === null || ppm < alertPpm ? 'LOW' : 'OK';
  return { costCents, priceCents, marginCents, marginPercent: ppm === null ? null : Math.round(ppm / 1000) / 10, level };
}

const calcLabel = (c: CalculationRow) => `${c.label ?? `${c.origin} → ${c.destination}`} · ${eur(c.totalCostCents)}`;

/** Sous une ligne du formulaire : choix du calcul et aperçu de la marge (le serveur recalcule à l'enregistrement). */
export function LineCost({ name }: { name: number }) {
  const choices = useCalculationChoices();
  const alertPpm = useMarginAlertPpm();
  const lines = (Form.useWatch('lines') ?? []) as Partial<Line>[];
  const line = lines[name];
  const calc = choices.data?.find((c) => c.id === line?.costCalculationId);
  const shown = profit(line, calc, alertPpm);
  const options = (choices.data ?? []).map((c) => ({ value: c.id, label: calcLabel(c) }));
  // Un calcul supprimé ou hors des 200 derniers reste affiché par son identifiant : on garde la valeur choisie
  return (
    <Flex gap={12} align="center" wrap>
      <Form.Item name={[name, 'costCalculationId']} style={{ marginBottom: 0, minWidth: 'min(360px, 100%)', flex: '0 1 460px' }}>
        <Select aria-label="Calcul de trajet relié" allowClear showSearch optionFilterProp="label" options={options} loading={choices.isLoading}
          placeholder="Relier à un calcul de trajet (prix de revient)" notFoundContent="Aucun calcul enregistré" />
      </Form.Item>
      {shown && (
        <>
          <span className="muted">
            Prix de revient {eur(shown.costCents)} · prix {eur(shown.priceCents)} · marge <strong>{eur(shown.marginCents)}</strong>
            {shown.marginPercent !== null && ` (${pct2(shown.marginPercent)})`}
            {line?.quantity && Number(line.quantity) !== 1 && <> · coût d’un trajet × {String(line.quantity).replace('.', ',')}</>}
          </span>
          <MarginTag level={shown.level} />
        </>
      )}
    </Flex>
  );
}

/** Sous les totaux du formulaire : rentabilité des lignes reliées. */
export function CostSummary() {
  const choices = useCalculationChoices();
  const alertPpm = useMarginAlertPpm();
  const lines = (Form.useWatch('lines') ?? []) as Partial<Line>[];
  const linked = lines.flatMap((line) => profit(line, choices.data?.find((c) => c.id === line?.costCalculationId), alertPpm) ?? []);
  if (!linked.length) return null;
  const total = profitOf(linked.reduce((s, p) => s + p.costCents, 0), linked.reduce((s, p) => s + p.priceCents, 0), alertPpm);
  return <Summary internal title="Rentabilité (aperçu)" total={total} linked={linked.length} all={lines.length} />;
}

function Summary({ title, total, linked, all, internal }: { title: string; total: QuoteProfit; linked: number; all: number; internal?: boolean }) {
  return (
    <Flex vertical gap={8} align="end" style={{ marginTop: 24 }}>
      {total.level === 'NEGATIVE' && <Alert type="error" showIcon style={{ width: '100%' }} title="Ce devis est vendu à perte : le prix est inférieur au prix de revient." />}
      {total.level === 'LOW' && <Alert type="warning" showIcon style={{ width: '100%' }} title="La marge est sous le seuil d’alerte des paramètres." />}
      <Flex gap={8} align="center">{internal && <InternalTag />}<strong>{title}</strong></Flex>
      <span>Prix de revient {eur(total.costCents)} · prix HT {eur(total.priceCents)} · marge <strong>{eur(total.marginCents)}</strong>{total.marginPercent !== null && ` (${pct2(total.marginPercent)})`}</span>
      <Flex gap={8} align="center"><MarginTag level={total.level} /><span className="muted">{linked} ligne{linked > 1 ? 's' : ''} sur {all} reliée{linked > 1 ? 's' : ''} à un calcul.</span></Flex>
    </Flex>
  );
}

/** Devis enregistré (lecture seule) : montants calculés par l'API. */
export function QuoteProfitability({ quote }: { quote: Quote }) {
  const p = quote.profitability;
  if (!p) return null;
  const lines = quote.lines.filter((l) => l.profit);
  return (
    <Section title="Rentabilité" extra={<InternalTag />}>
      <ScrollTable<Line>
        size="small" pagination={false} scroll={{ x: 'max-content' }} rowKey={(l) => quote.lines.indexOf(l)} dataSource={lines}
        columns={[
          { title: 'Ligne', render: (_, l) => <><strong>{l.designation}</strong><div className="muted">{l.costCalculation?.label ?? `${l.costCalculation?.origin} → ${l.costCalculation?.destination}`}</div></> },
          { title: 'Prix de revient', align: 'right', render: (_, l) => eur(l.profit?.costCents) },
          { title: 'Prix HT', align: 'right', render: (_, l) => eur(l.profit?.priceCents) },
          { title: 'Marge', align: 'right', render: (_, l) => `${eur(l.profit?.marginCents)}${l.profit?.marginPercent != null ? ` (${pct2(l.profit.marginPercent)})` : ''}` },
          { title: '', render: (_, l) => l.profit && <MarginTag level={l.profit.level} /> },
        ]}
      />
      <Summary title="Total des lignes reliées" total={p} linked={p.linkedLines} all={p.totalLines} />
    </Section>
  );
}
