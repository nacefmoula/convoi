// Transport d'une mission (km, jours, péages), prévu et réel : il alimente le résultat de gestion.
// Prévu = saisi au bureau ou repris d'un calcul de trajet ; réel = figé à la livraison depuis le GPS, corrigeable ici.
// Le calcul prend le réel s'il existe, sinon le prévu (valeur par valeur).
import { Col, Form, InputNumber, Row, Select } from 'antd';
import { api, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { dateTime } from '../format';
import type { CalculationRow } from '../cost/types';
import { FormModal } from './ui';

/** Les six valeurs d'une mission, en centimes pour les péages (comme l'API). */
export interface TransportValues {
  plannedKm?: number | null;
  plannedDays?: number | null;
  plannedTollsCents?: number | null;
  actualKm?: number | null;
  actualDays?: number | null;
  actualTollsCents?: number | null;
  costCalculationId?: string | null;
}

const toEuros = (cents?: number | null) => (cents == null ? undefined : cents / 100);
const toCents = (euros?: number | null) => (euros == null ? null : Math.round(euros * 100));

/** Valeurs de la mission → champs du formulaire (péages en euros). */
export const transportForm = (m: TransportValues) => ({
  plannedKm: m.plannedKm ?? undefined, plannedDays: m.plannedDays ?? undefined, plannedTolls: toEuros(m.plannedTollsCents),
  actualKm: m.actualKm ?? undefined, actualDays: m.actualDays ?? undefined, actualTolls: toEuros(m.actualTollsCents),
  costCalculationId: m.costCalculationId ?? undefined,
});

type FormValues = ReturnType<typeof transportForm>;

/** Champs du formulaire → corps de l'API (péages en centimes, vide = null). */
export const plannedBody = ({ plannedTolls, ...values }: Partial<FormValues>) => ({ ...values, plannedTollsCents: toCents(plannedTolls) });

const KM = { min: 0, max: 20_000, precision: 0, suffix: 'km', style: { width: '100%' } } as const;
const DAYS = { min: 0, max: 60, precision: 0, suffix: 'j', style: { width: '100%' } } as const;
const TOLLS = { min: 0, max: 100_000, precision: 2, decimalSeparator: ',', suffix: '€', style: { width: '100%' } } as const;

/** Calcul de trajet à reprendre : seulement pour qui peut les lire (comptabilité, administration). */
function CalculationSelect() {
  const { data, isFetching } = useApi<CalculationRow[]>('/cost/calculations', { params: { limit: 200 } });
  return (
    <Select allowClear showSearch={{ optionFilterProp: 'label' }} loading={isFetching} placeholder="Aucun" style={{ width: '100%' }}
      options={data?.map((c) => ({ value: c.id, label: `${c.label ?? `${c.origin} → ${c.destination}`} · ${dateTime(c.createdAt)}` }))} />
  );
}

/** Transport prévu, dans le formulaire de mission. */
export function PlannedFields() {
  const calculations = useCan('COMPTA');
  return (
    <>
      <Col span={24}>
        <strong>Transport prévu</strong>
        <div className="muted" style={{ marginBottom: 8 }}>Pour le résultat de gestion : kilomètres aller et retour à vide compris, jours mobilisés, péages et frais. Le réel, relevé au GPS à la livraison, prime sur ces valeurs.</div>
      </Col>
      <Col span={8}><Form.Item name="plannedKm" label="Kilomètres"><InputNumber {...KM} /></Form.Item></Col>
      <Col span={8}><Form.Item name="plannedDays" label="Jours"><InputNumber {...DAYS} /></Form.Item></Col>
      <Col span={8}><Form.Item name="plannedTolls" label="Péages et frais"><InputNumber {...TOLLS} /></Form.Item></Col>
      {calculations && (
        <Col span={24}>
          <Form.Item name="costCalculationId" label="Reprendre un calcul de trajet (facultatif)" extra="Les valeurs laissées vides ci-dessus sont reprises du calcul : kilomètres, jours, péages et frais.">
            <CalculationSelect />
          </Form.Item>
        </Col>
      )}
    </>
  );
}

/** Corriger le prévu et le réel d'une mission (exploitation ou comptabilité), même après la livraison. */
export function TransportModal({ mission, onClose }: { mission: { id: string; reference: string } & TransportValues; onClose: () => void }) {
  const { run, pending } = useAction();
  const calculations = useCan('COMPTA');
  const save = ({ plannedTolls, actualTolls, costCalculationId: _calculation, ...values }: Partial<FormValues>) =>
    run(() => api.patch(`/missions/${mission.id}/transport`, {
      plannedKm: values.plannedKm ?? null, plannedDays: values.plannedDays ?? null, plannedTollsCents: toCents(plannedTolls),
      actualKm: values.actualKm ?? null, actualDays: values.actualDays ?? null, actualTollsCents: toCents(actualTolls),
    }), 'Transport corrigé');
  return (
    <FormModal<Partial<FormValues>> title={`Transport de ${mission.reference}`} open onClose={onClose} pending={pending} width={640} initialValues={transportForm(mission)} onSubmit={save}>
      <p className="muted" style={{ marginTop: 0 }}>
        Le calcul prend le réel s’il existe, sinon le prévu, valeur par valeur. Un champ vidé redevient « non renseigné ».
        {calculations && mission.costCalculationId && ' Cette mission est reliée à un calcul de trajet.'}
      </p>
      <Row gutter={16}>
        <Col span={12}><strong>Prévu</strong></Col>
        <Col span={12}><strong>Réel</strong> <span className="muted">(GPS à la livraison)</span></Col>
        <Col span={12}><Form.Item name="plannedKm" label="Kilomètres"><InputNumber {...KM} /></Form.Item></Col>
        <Col span={12}><Form.Item name="actualKm" label="Kilomètres"><InputNumber {...KM} /></Form.Item></Col>
        <Col span={12}><Form.Item name="plannedDays" label="Jours"><InputNumber {...DAYS} /></Form.Item></Col>
        <Col span={12}><Form.Item name="actualDays" label="Jours"><InputNumber {...DAYS} /></Form.Item></Col>
        <Col span={12}><Form.Item name="plannedTolls" label="Péages et frais"><InputNumber {...TOLLS} /></Form.Item></Col>
        <Col span={12}><Form.Item name="actualTolls" label="Péages et frais"><InputNumber {...TOLLS} /></Form.Item></Col>
      </Row>
    </FormModal>
  );
}
