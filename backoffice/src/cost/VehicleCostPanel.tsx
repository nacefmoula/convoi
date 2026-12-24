import { TERMS } from './terms';
import { Alert, Button, Col, Descriptions, Flex, Form, Row, Select } from 'antd';
import { api, useAction, useApi } from '../api';
import { DayPicker, Loaded, Section, StatusTag } from '../components/ui';
import { toDay } from '../format';
import { EuroInput, IntInput, LitresInput, McInput } from './fields';
import { atMost } from '../limits';
import { Disclaimer, NoSettings } from './Disclaimer';
import { eur, perKm, perLitre } from './format';
import { ToVerifyBadge } from './ToVerify';
import { useChanges } from '../sending';
import type { Holding, VehicleCostView, VehicleSheet } from './types';

const HOLDINGS: { value: Holding; label: string }[] = [
  { value: 'LOA', label: 'Location avec option d’achat (LOA)' },
  { value: 'LLD', label: 'Location longue durée (LLD)' },
  { value: 'ACHAT', label: 'Achat' },
];

/** Champs de la fiche enregistrés tels quels ; `null` = vide. */
const NULLABLE = ['rentMonths', 'purchasePriceCents', 'amortizationYears', 'residualValueCents', 'consumptionDeciL', 'annualKm', 'tyreSetCents', 'tyreLifeKm', 'maintenanceAnnualCents', 'maintenancePerKmMc'] as const;
const AMOUNTS = ['monthlyRentCents', 'insuranceAnnualCents', 'taxesAnnualCents', 'parkingAnnualCents'] as const;

/** Onglet « Coûts » d'un camion ou d'une remorque : la fiche à saisir, et CK / CJ calculés. */
export default function VehicleCostPanel({ kind, id }: { kind: 'trucks' | 'trailers'; id: string }) {
  const query = useApi<VehicleCostView>(`/cost/${kind}/${id}`);
  return (
    <>
      <Disclaimer />
      <Loaded query={query}>{(view) => <Content key={view.sheet?.id ?? 'nouvelle'} kind={kind} id={id} view={view} />}</Loaded>
    </>
  );
}

function toBody(values: VehicleSheet): Record<string, unknown> {
  const body: Record<string, unknown> = { holding: values.holding, note: values.note || null, rentEndDate: values.rentEndDate ?? null };
  for (const key of AMOUNTS) body[key] = values[key] ?? 0;
  for (const key of NULLABLE) body[key] = values[key] ?? null;
  return body;
}

function Content({ kind, id, view }: { kind: 'trucks' | 'trailers'; id: string; view: VehicleCostView }) {
  const truck = kind === 'trucks';
  const { run, pending } = useAction();
  const [form] = Form.useForm<VehicleSheet>();
  const holding = Form.useWatch('holding', form) ?? view.sheet?.holding ?? 'ACHAT';
  const { sheet, costs } = view;

  const start = { holding: 'ACHAT', monthlyRentCents: 0, insuranceAnnualCents: 0, taxesAnnualCents: 0, parkingAnnualCents: 0, ...sheet, rentEndDate: toDay(sheet?.rentEndDate) } as VehicleSheet;
  const changes = useChanges(toBody(start));
  const save = async (values: VehicleSheet) => {
    const body = toBody(values);
    if (await run(() => api.put(`/cost/${kind}/${id}`, sheet ? changes.of(body) : body), 'Fiche coûts enregistrée')) changes.saved(body);
  };

  return (
    <>
      {view.year === null && <NoSettings />}
      {sheet?.active === false && <Alert type="info" showIcon style={{ marginBottom: 16 }} title="Contrat de location terminé : cette fiche ne compte plus" description="Elle est gardée pour l’historique. La compléter ne suffit pas à la remettre dans les calculs : si le véhicule roule toujours, déclarez un nouveau contrat dans Parc › LLD / LOA (rôle Parc ou administrateur)." />}
      {view.warnings.map((w) => <p key={w} className="muted">{w}</p>)}
      <Row gutter={16}>
        <Col xs={24} xl={13}>
          <Section
            title="Fiche coûts"
            extra={sheet?.toVerify && (
              <ToVerifyBadge what="les valeurs de cette fiche" onValidate={() => run(() => api.put(`/cost/${kind}/${id}`, { toVerify: false }), 'Fiche marquée comme vérifiée')} />
            )}
          >
            <Form<VehicleSheet> form={form} layout="vertical" validateTrigger="onBlur" onFinish={(values) => void save(values)}
              initialValues={start}>
              <Form.Item name="holding" label="Mode de détention"><Select options={HOLDINGS} /></Form.Item>
              {holding === 'ACHAT' ? (
                <Row gutter={12}>
                  <Col span={8}><Form.Item name="purchasePriceCents" label="Prix d’achat" rules={atMost('purchasePriceCents')}><EuroInput /></Form.Item></Col>
                  <Col span={8}><Form.Item name="amortizationYears" label="Amortissement"><IntInput suffix="ans" min={1} max={40} /></Form.Item></Col>
                  <Col span={8}><Form.Item name="residualValueCents" label="Valeur résiduelle" rules={atMost('residualValueCents')}><EuroInput /></Form.Item></Col>
                </Row>
              ) : (
                <Row gutter={12}>
                  <Col span={8}><Form.Item name="monthlyRentCents" label="Loyer mensuel" rules={atMost('monthlyRentCents')}><EuroInput /></Form.Item></Col>
                  <Col span={8}><Form.Item name="rentMonths" label="Durée"><IntInput suffix="mois" min={1} max={240} /></Form.Item></Col>
                  <Col span={8}><Form.Item name="rentEndDate" label="Fin du contrat"><DayPicker /></Form.Item></Col>
                </Row>
              )}
              <Row gutter={12}>
                <Col span={8}><Form.Item name="insuranceAnnualCents" label="Assurance par an" rules={atMost('insuranceAnnualCents')}><EuroInput /></Form.Item></Col>
                <Col span={8}><Form.Item name="taxesAnnualCents" label="Taxes par an" rules={atMost('taxesAnnualCents')}><EuroInput /></Form.Item></Col>
                <Col span={8}><Form.Item name="parkingAnnualCents" label="Stationnement par an" rules={atMost('parkingAnnualCents')}><EuroInput /></Form.Item></Col>
              </Row>
              <Row gutter={12}>
                {truck && <Col span={8}><Form.Item name="consumptionDeciL" label="Consommation" rules={atMost('consumptionDeciL')}><LitresInput min={1} /></Form.Item></Col>}
                <Col span={truck ? 8 : 12}><Form.Item name="annualKm" label="Km annuels prévus" rules={atMost('annualKm')}><IntInput suffix="km" min={1} /></Form.Item></Col>
              </Row>
              <Row gutter={12}>
                <Col span={12}><Form.Item name="tyreSetCents" label="Pneus : un train complet" rules={atMost('tyreSetCents')}><EuroInput /></Form.Item></Col>
                <Col span={12}><Form.Item name="tyreLifeKm" label="Pneus : durée de vie" rules={atMost('tyreLifeKm')}><IntInput suffix="km" min={1} /></Form.Item></Col>
              </Row>
              <Row gutter={12}>
                <Col span={12}><Form.Item name="maintenanceAnnualCents" label="Entretien : budget annuel" rules={atMost('maintenanceAnnualCents')}><EuroInput /></Form.Item></Col>
                <Col span={12}><Form.Item name="maintenancePerKmMc" label="Ou entretien au km" rules={atMost('maintenancePerKmMc')} extra="Prioritaire s’il est renseigné"><McInput suffix="€/km" /></Form.Item></Col>
              </Row>
              <Flex justify="end"><Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button></Flex>
            </Form>
          </Section>
        </Col>
        <Col xs={24} xl={11}>
          <Section title="Résultat calculé">
            {!costs ? <p className="muted">Enregistrez la fiche pour voir le coût kilométrique (CK) et le terme journalier (CJ).</p> : (
              <>
                <h4>{TERMS.ck} : {perKm(costs.ck.totalMc)}</h4>
                <p className="muted" style={{ marginTop: -4 }}>{truck ? 'Du tracteur seul' : 'De la remorque seule'} : {TERMS.ckContent}.</p>
                <Descriptions size="small" column={1} bordered items={[
                  ...(truck ? [{ label: <>Carburant{view.fuel && <span className="muted"> (prix net du litre : {perLitre(view.fuel.net.netMc)})</span>}</>, children: perKm(costs.ck.fuelMc) }] : []),
                  { label: 'Pneumatiques', children: perKm(costs.ck.tyresMc) },
                  { label: 'Entretien et réparations', children: perKm(costs.ck.maintenanceMc) },
                ]} />
                <h4 style={{ marginTop: 16 }}>CJ, terme journalier : {eur(costs.cj.perDayCents)} par jour</h4>
                <Descriptions size="small" column={1} bordered items={[
                  { label: holding === 'ACHAT' ? 'Amortissement' : 'Loyers', children: `${eur(costs.cj.holdingAnnualCents)} par an` },
                  { label: 'Assurance', children: `${eur(costs.cj.insuranceAnnualCents)} par an` },
                  { label: 'Taxes', children: `${eur(costs.cj.taxesAnnualCents)} par an` },
                  { label: 'Stationnement', children: `${eur(costs.cj.parkingAnnualCents)} par an` },
                  ...(truck ? [{ label: 'Frais de structure (part du camion)', children: `${eur(costs.cj.structureAnnualCents)} par an` }] : []),
                  { label: 'Total annuel', children: <strong>{eur(costs.cj.totalAnnualCents)}</strong> },
                ]} />
                {costs.warnings.map((w) => <p key={w} style={{ marginTop: 8 }}><StatusTag tone="gold">{w}</StatusTag></p>)}
                <p className="muted" style={{ marginTop: 12 }}>
                  Le coût réel de l’entretien (module Maintenance) ne sera comparé au budget prévu que lorsque les coûts y seront saisis.
                </p>
              </>
            )}
          </Section>
        </Col>
      </Row>
    </>
  );
}
