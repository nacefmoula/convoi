import { Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, Flex, Form, Input, InputNumber, Select, Typography } from 'antd';
import { euros, meters } from '../format';
import type { Line } from '../types';
import { ScrollTable } from './ui';

const VAT_RATES = [20, 10, 5.5, 2.1, 0];
const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const lineTotal = (line?: Partial<Line>) => cents(Number(line?.quantity ?? 0) * Number(line?.unitPriceHt ?? 0));

export const NEW_LINE = { designation: '', quantity: 1, unit: null, unitPriceHt: undefined, vatRate: 20, loadingMeters: undefined };

/** Valeurs de formulaire à partir des lignes de l'API (nombres en texte). */
export const toFormLines = (lines: Line[]) =>
  lines.map(({ designation, quantity, unit, unitPriceHt, vatRate, loadingMeters, waybillId, costCalculationId }) => ({
    designation, unit, waybillId: waybillId ?? null,
    quantity: Number(quantity), unitPriceHt: Number(unitPriceHt), vatRate: Number(vatRate),
    loadingMeters: loadingMeters == null ? undefined : Number(loadingMeters),
    // Seules les lignes de devis ont ce champ : une facture ne doit pas l'envoyer à l'API
    ...(costCalculationId !== undefined ? { costCalculationId } : {}),
  }));

/** Lignes attendues par l'API ; `waybillId` n'existe que sur les factures. */
export const toApiLines = (lines: Line[], withWaybill: boolean) =>
  lines.map(({ waybillId, unit, loadingMeters, ...line }) => ({ ...line, unit: unit || null, loadingMeters: loadingMeters ?? null, ...(withWaybill ? { waybillId: waybillId ?? null } : {}) }));

const COLUMNS = '1fr 90px 90px 90px 130px 90px 110px 32px';

/** Saisie des lignes d'un devis, d'une facture ou d'un avoir (champ `lines` du formulaire). */
export function LinesEditor({ renderLine, footer }: {
  /** Sous chaque ligne (devis : lien vers un calcul de trajet). */
  renderLine?: (name: number) => ReactNode;
  /** Sous les totaux (devis : rentabilité). */
  footer?: ReactNode;
} = {}) {
  const lines = (Form.useWatch('lines') ?? []) as Partial<Line>[];
  // Aperçu : les montants enregistrés sont toujours ceux calculés par l'API
  const bases = new Map<number, number>();
  for (const line of lines) {
    const rate = Number(line?.vatRate ?? 0);
    bases.set(rate, (bases.get(rate) ?? 0) + lineTotal(line));
  }
  const ht = [...bases.values()].reduce((sum, base) => sum + base, 0);
  const vat = [...bases].reduce((sum, [rate, base]) => sum + cents((base * rate) / 100), 0);

  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 890 }}>
        <div style={{ display: 'grid', gridTemplateColumns: COLUMNS, gap: 8, fontWeight: 600, marginBottom: 8 }}>
          <span>Désignation</span><span>Qté</span><span>Unité</span><span title="Mètres de plancher (MPL), facultatif : imprimés sous la désignation">Plancher</span><span>PU HT</span><span>TVA</span><span style={{ textAlign: 'right' }}>Total HT</span><span />
        </div>
        <Form.List name="lines" rules={[{ validator: (_, value?: unknown[]) => (value?.length ? Promise.resolve() : Promise.reject(new Error('Ajoutez au moins une ligne'))) }]}>
          {(fields, { add, remove }, { errors }) => (
            <>
              {fields.map(({ key, name }) => (
                <div key={key} style={{ display: 'grid', gridTemplateColumns: COLUMNS, gap: 8, alignItems: 'start' }}>
                  <Form.Item name={[name, 'designation']} rules={[{ required: true, whitespace: true, message: 'Désignation obligatoire' }]} style={{ marginBottom: 12 }}>
                    <Input.TextArea autoSize maxLength={300} aria-label="Désignation" />
                  </Form.Item>
                  <Form.Item name={[name, 'quantity']} rules={[{ required: true, message: 'Obligatoire' }, { type: 'number', max: 999_999, message: '999 999 au maximum' }]} style={{ marginBottom: 12 }}>
                    <InputNumber min={0.01} precision={2} decimalSeparator="," controls={false} aria-label="Quantité" style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name={[name, 'unit']} style={{ marginBottom: 12 }}><Input maxLength={20} placeholder="h, voyage" aria-label="Unité" /></Form.Item>
                  <Form.Item name={[name, 'loadingMeters']} style={{ marginBottom: 12 }}><InputNumber min={0.01} max={99.99} precision={2} decimalSeparator="," controls={false} suffix="m" aria-label="Mètres de plancher" style={{ width: '100%' }} /></Form.Item>
                  <Form.Item name={[name, 'unitPriceHt']} rules={[{ required: true, message: 'Prix obligatoire' }, { type: 'number', max: 9_999_999, message: '9 999 999 € au maximum' }]} style={{ marginBottom: 12 }}>
                    <InputNumber min={0} precision={2} decimalSeparator="," controls={false} suffix="€" aria-label="Prix unitaire HT" style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name={[name, 'vatRate']} style={{ marginBottom: 12 }}>
                    <Select aria-label="Taux de TVA" options={VAT_RATES.map((value) => ({ value, label: `${String(value).replace('.', ',')} %` }))} />
                  </Form.Item>
                  <div style={{ textAlign: 'right', lineHeight: '32px' }}>{euros(lineTotal(lines[name]))}</div>
                  <Button type="text" danger icon={<Trash2 />} aria-label="Supprimer la ligne" onClick={() => remove(name)} />
                  <Form.Item name={[name, 'waybillId']} hidden><Input /></Form.Item>
                  {renderLine && <div style={{ gridColumn: '1 / -1', marginBottom: 12 }}>{renderLine(name)}</div>}
                </div>
              ))}
              <Form.ErrorList errors={errors} />
              {/* `lines` : le champ à corriger quand il ne reste aucune ligne */}
              <Button id="lines" icon={<Plus />} onClick={() => add(NEW_LINE)}>Ajouter une ligne</Button>
            </>
          )}
        </Form.List>
        <TotalsBlock rows={[['Total HT', ht], ['TVA', vat], ['Total TTC', ht + vat]]} />
        {footer}
      </div>
    </div>
  );
}

/** Lignes d'un document qui ne se modifie plus. */
export const LinesTable = ({ lines }: { lines: Line[] }) => (
  <ScrollTable<Line>
    size="small"
    pagination={false}
    scroll={{ x: 'max-content' }}
    rowKey={(line) => lines.indexOf(line)}
    dataSource={lines}
    columns={[
      { title: 'Désignation', render: (_, l) => <>{l.designation}{l.loadingMeters != null && <div className="muted">Mètres de plancher : {meters(l.loadingMeters)}</div>}</> },
      { title: 'Qté', align: 'right', render: (_, l) => `${String(l.quantity).replace('.', ',')} ${l.unit ?? ''}` },
      { title: 'PU HT', align: 'right', render: (_, l) => euros(l.unitPriceHt) },
      { title: 'TVA', align: 'right', render: (_, l) => `${String(l.vatRate).replace('.', ',')} %` },
      { title: 'Total HT', align: 'right', render: (_, l) => euros(lineTotal(l)) },
    ]}
  />
);

/** Totaux alignés à droite ; la dernière ligne ressort. */
export const TotalsBlock = ({ rows }: { rows: [label: string, value: string | number][] }) => (
  <Flex vertical align="end" style={{ marginTop: 16 }}>
    {rows.map(([label, value], i) => (
      <Flex key={label} justify="space-between" style={{ width: 280 }}>
        <Typography.Text strong={i === rows.length - 1}>{label}</Typography.Text>
        <Typography.Text strong={i === rows.length - 1}>{euros(value)}</Typography.Text>
      </Flex>
    ))}
  </Flex>
);
