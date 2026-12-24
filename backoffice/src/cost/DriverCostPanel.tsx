import { Button, Col, Flex, Form, Row, Switch, Table } from 'antd';
import { Info } from 'lucide-react';
import { api, useAction, useApi } from '../api';
import { Loaded, ScrollTable, Section, StatusTag } from '../components/ui';
import { EuroInput, IntInput, PercentInput } from './fields';
import { atMost } from '../limits';
import { Disclaimer, NoSettings, REDUCTIONS_NOTE } from './Disclaimer';
import { eur, pct } from './format';
import { VerifyYearBadge } from './ToVerify';
import { useChanges } from '../sending';
import type { ContributionLine, DriverCostView, DriverSheet } from './types';

const AMOUNTS = ['baseMonthlyCents', 'overtimeMonthlyCents', 'seniorityBonusAnnualCents', 'thirteenthMonthAnnualCents', 'otherBonusesAnnualCents', 'benefitsAnnualCents', 'reductionsAnnualCents'] as const;
const COUNTS = ['travelMeals', 'travelSnacks', 'travelNights', 'travelGrandDeplacement'] as const;

/** Onglet « Coût employeur » d'un conducteur : salaire, cotisations ligne par ligne, coût par an et par jour. */
export default function DriverCostPanel({ id }: { id: string }) {
  const query = useApi<DriverCostView>(`/cost/drivers/${id}`);
  return (
    <>
      <Disclaimer />
      <Loaded query={query}>{(view) => <Content key={view.sheet?.id ?? 'nouvelle'} id={id} view={view} />}</Loaded>
    </>
  );
}

type Values = DriverSheet & { direct: boolean };
function toBody(values: Values): Record<string, unknown> {
  const body: Record<string, unknown> = { atmpRatePpm: values.atmpRatePpm ?? 0, note: values.note || null };
  for (const key of AMOUNTS) body[key] = values[key] ?? 0;
  for (const key of COUNTS) body[key] = values[key] ?? 0;
  // Saisie directe : remplace le calcul au barème. Décochée : on revient au barème.
  body.travelDirectAnnualCents = values.direct ? (values.travelDirectAnnualCents ?? 0) : null;
  return body;
}

function Content({ id, view }: { id: string; view: DriverCostView }) {
  const { run, pending } = useAction();
  const [form] = Form.useForm<Values>();
  const direct = Form.useWatch('direct', form) ?? view.sheet?.travelDirectAnnualCents != null;
  const { sheet, employer } = view;

  const start = { baseMonthlyCents: 0, overtimeMonthlyCents: 0, atmpRatePpm: 0, reductionsAnnualCents: 0, direct: sheet?.travelDirectAnnualCents != null, ...sheet } as Values;
  const changes = useChanges(toBody(start));
  const save = async (values: Values) => {
    const body = toBody(values);
    if (await run(() => api.put(`/cost/drivers/${id}`, sheet ? changes.of(body) : body), 'Fiche enregistrée')) changes.saved(body);
  };

  return (
    <>
      {view.year === null && <NoSettings />}
      <Row gutter={16}>
        <Col xs={24} xl={10}>
          <Section title="Rémunération">
            <Form form={form} layout="vertical" validateTrigger="onBlur" onFinish={(values) => void save(values)}
              initialValues={start}>
              <Row gutter={12}>
                <Col span={12}><Form.Item name="baseMonthlyCents" label="Salaire brut mensuel" rules={atMost('baseMonthlyCents')}><EuroInput /></Form.Item></Col>
                <Col span={12}><Form.Item name="overtimeMonthlyCents" label="Heures supplémentaires (par mois)" rules={atMost('overtimeMonthlyCents')}><EuroInput /></Form.Item></Col>
              </Row>
              <Row gutter={12}>
                <Col span={8}><Form.Item name="seniorityBonusAnnualCents" label="Ancienneté (par an)" rules={atMost('seniorityBonusAnnualCents')}><EuroInput /></Form.Item></Col>
                <Col span={8}><Form.Item name="thirteenthMonthAnnualCents" label="13e mois" rules={atMost('thirteenthMonthAnnualCents')}><EuroInput /></Form.Item></Col>
                <Col span={8}><Form.Item name="otherBonusesAnnualCents" label="Autres primes" rules={atMost('otherBonusesAnnualCents')}><EuroInput /></Form.Item></Col>
              </Row>
              <Form.Item name="benefitsAnnualCents" label="Avantages par an" rules={atMost('benefitsAnnualCents')} extra="Mutuelle part employeur, tickets...">
                <EuroInput />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}><Form.Item name="atmpRatePpm" label="Taux AT/MP de l’entreprise"><PercentInput max={1_000_000} /></Form.Item></Col>
                <Col span={12}>
                  <Form.Item name="reductionsAnnualCents" label="Réductions de cotisations par an" rules={atMost('reductionsAnnualCents')} extra="D’après le bulletin ou l’expert-comptable"><EuroInput /></Form.Item>
                </Col>
              </Row>
              <Form.Item name="direct" label="Frais de déplacement" valuePropName="checked" extra="Au barème (nombre de repas, découchers...) ou saisis directement">
                <Switch checkedChildren="Saisie directe" unCheckedChildren="Au barème" />
              </Form.Item>
              {direct ? (
                <Form.Item name="travelDirectAnnualCents" label="Frais de déplacement par an" rules={atMost('travelDirectAnnualCents')}><EuroInput /></Form.Item>
              ) : (
                <Row gutter={12}>
                  <Col span={6}><Form.Item name="travelMeals" label="Repas" rules={atMost('travelMeals')}><IntInput /></Form.Item></Col>
                  <Col span={6}><Form.Item name="travelSnacks" label="Casse-croûte" rules={atMost('travelSnacks')}><IntInput /></Form.Item></Col>
                  <Col span={6}><Form.Item name="travelNights" label="Découchers" rules={atMost('travelNights')}><IntInput /></Form.Item></Col>
                  <Col span={6}><Form.Item name="travelGrandDeplacement" label="Grands dépl." rules={atMost('travelGrandDeplacement')}><IntInput /></Form.Item></Col>
                </Row>
              )}
              <Flex justify="end"><Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button></Flex>
            </Form>
          </Section>
        </Col>
        <Col xs={24} xl={14}>
          <Section title="Coût employeur" extra={view.toVerify && view.year !== null && <VerifyYearBadge year={view.year} />}>
            {!employer || !sheet ? <p className="muted">Enregistrez la fiche pour voir le détail des cotisations.</p> : (
              <>
                <Flex gap="large" wrap align="baseline" style={{ marginBottom: 12 }}>
                  <div><div className="muted">Coût employeur par an</div><strong className="cost-big">{eur(employer.employerCostAnnualCents)}</strong></div>
                  <div><div className="muted">Par jour travaillé</div><strong className="cost-big">{eur(employer.costPerDayCents)}</strong></div>
                  <div><div className="muted">Par heure</div><strong className="cost-big">{eur(employer.costPerHourCents)}</strong></div>
                </Flex>
                {sheet.reductionsAnnualCents === 0 && (
                  <p><StatusTag tone="gold" icon={Info}>{REDUCTIONS_NOTE}</StatusTag></p>
                )}
                <ScrollTable<ContributionLine>
                  size="small" rowKey="code" pagination={false} dataSource={employer.lines} scroll={{ x: 'max-content' }}
                  columns={[
                    { title: 'Cotisation patronale', dataIndex: 'label' },
                    { title: 'Taux', dataIndex: 'ratePpm', align: 'right', render: pct },
                    { title: 'Assiette / mois', dataIndex: 'baseMonthlyCents', align: 'right', render: eur },
                    { title: 'Par mois', dataIndex: 'monthlyCents', align: 'right', render: eur },
                    { title: 'Par an', dataIndex: 'annualCents', align: 'right', render: eur },
                  ]}
                  summary={() => (
                    <>
                      <Row2 label="Total des cotisations" value={employer.contributionsAnnualCents} monthly={employer.contributionsMonthlyCents} strong />
                      {employer.reductionsAnnualCents > 0 && <Row2 label="Réductions de cotisations" value={-employer.reductionsAnnualCents} />}
                    </>
                  )}
                />
                <ScrollTable
                  size="small" style={{ marginTop: 12 }} pagination={false} showHeader={false} rowKey="label"
                  dataSource={[
                    { label: 'Salaire brut annuel (primes comprises)', value: employer.grossAnnualCents },
                    { label: 'Cotisations patronales nettes des réductions', value: employer.contributionsAnnualCents - employer.reductionsAnnualCents },
                    { label: 'Avantages', value: employer.benefitsAnnualCents },
                    { label: 'Frais de déplacement', value: employer.travelAnnualCents },
                    { label: 'Coût employeur annuel', value: employer.employerCostAnnualCents, strong: true },
                  ]}
                  columns={[
                    { dataIndex: 'label', render: (text: string, row) => (row.strong ? <strong>{text}</strong> : text) },
                    { dataIndex: 'value', align: 'right', render: (value: number, row) => (row.strong ? <strong>{eur(value)}</strong> : eur(value)) },
                  ]}
                />
                <p className="muted" style={{ marginTop: 8 }}>
                  Charges nettes : {pct(employer.netChargeRatePpm)} du brut. Cotisations calculées sur le brut lissé sur 12 mois ({eur(employer.grossMonthlyCents)} par mois), arrondies au centime ligne par ligne.
                </p>
                {employer.warnings.map((w) => <p key={w}><StatusTag tone="gold">{w}</StatusTag></p>)}
              </>
            )}
          </Section>
        </Col>
      </Row>
    </>
  );
}

function Row2({ label, value, monthly, strong }: { label: string; value: number; monthly?: number; strong?: boolean }) {
  const text = (content: string) => (strong ? <strong>{content}</strong> : content);
  return (
    <Table.Summary.Row>
      <Table.Summary.Cell index={0} colSpan={3}>{text(label)}</Table.Summary.Cell>
      <Table.Summary.Cell index={1} align="right">{monthly === undefined ? '' : text(eur(monthly))}</Table.Summary.Cell>
      <Table.Summary.Cell index={2} align="right">{text(eur(value))}</Table.Summary.Cell>
    </Table.Summary.Row>
  );
}
