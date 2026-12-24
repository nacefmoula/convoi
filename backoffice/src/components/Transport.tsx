// Transport d'une mission (km, jours, péages), prévu et réel : il alimente le résultat de gestion.
// Prévu = saisi au bureau ou repris d'un calcul de trajet ; réel = figé à la livraison depuis le GPS, corrigeable ici.
// Le calcul prend le réel s'il existe, sinon le prévu (valeur par valeur).
import { Alert, Col, Form, InputNumber, Row, Select, type SelectProps } from 'antd';
import type { ReturnMode } from '../cost/types';
import { api, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { dateTime } from '../format';
import type { KmSource } from '../types';
import type { CalculationRow } from '../cost/types';
import RouteKm, { KM_SOURCE_LABEL } from './RouteKm';
import { FormModal } from './ui';

/** Transport d'une mission, en centimes pour les péages (comme l'API). */
export interface TransportValues {
  plannedKm?: number | null;
  plannedKmSource?: KmSource | null;
  plannedDays?: number | null;
  plannedTollsCents?: number | null;
  actualKm?: number | null;
  actualDays?: number | null;
  actualDriverDays?: number | null;
  loadingMeters?: number | string | null;
  actualTollsCents?: number | null;
  costCalculationId?: string | null;
  returnMode?: ReturnMode;
  returnLoadedKm?: number | null;
  gpsPartialKm?: number | null;
}

/** Mode de retour d'une mission : le retour s'ajoute toujours à partir des km d'aller (jamais des km GPS, qui s'arrêtent à la livraison). */
export const RETURN_MODES: Record<ReturnMode, { label: string; help: string }> = {
  VIDE: { label: 'Retour à vide', help: 'Autant de km au retour qu’à l’aller, entièrement dans le coût de cette mission.' },
  CHARGE: { label: 'Retour chargé', help: 'Le retour ramène une autre marchandise : le coût de l’aller-retour est réparti avec elle, au prorata des km.' },
  TAUX_MOYEN: { label: 'Taux moyen', help: 'On ajoute les km à vide moyens de l’entreprise (réglés dans le prix de revient) : km totaux = km en charge / (1 - taux).' },
};
const RETURN_OPTIONS = (Object.keys(RETURN_MODES) as ReturnMode[]).map((value) => ({ value, label: RETURN_MODES[value].label }));

const toEuros = (cents?: number | null) => (cents == null ? undefined : cents / 100);
const toCents = (euros?: number | null) => (euros == null ? null : Math.round(euros * 100));

/** Valeurs de la mission → champs du formulaire (péages en euros). */
export const transportForm = (m: TransportValues) => ({
  plannedKm: m.plannedKm ?? undefined, plannedKmSource: m.plannedKmSource ?? undefined, plannedDays: m.plannedDays ?? undefined, plannedTolls: toEuros(m.plannedTollsCents),
  actualKm: m.actualKm ?? undefined, actualDays: m.actualDays ?? undefined, actualDriverDays: m.actualDriverDays ?? undefined, actualTolls: toEuros(m.actualTollsCents),
  costCalculationId: m.costCalculationId ?? undefined,
  returnMode: m.returnMode ?? 'VIDE', returnLoadedKm: m.returnLoadedKm ?? undefined,
  loadingMeters: m.loadingMeters == null ? undefined : Number(m.loadingMeters),
});

type FormValues = ReturnType<typeof transportForm>;

/** Champs du formulaire → corps de l'API (péages en centimes, vide = null). */
export const plannedBody = ({ plannedTolls, ...values }: Partial<FormValues>) => ({ ...values, plannedTollsCents: toCents(plannedTolls) });

const KM = { min: 0, max: 20_000, precision: 0, suffix: 'km', style: { width: '100%' } } as const;
const DAYS = { min: 0, max: 60, precision: 0, suffix: 'j', style: { width: '100%' } } as const;
const METERS = { min: 0.01, max: 99.99, precision: 2, decimalSeparator: ',', suffix: 'm', style: { width: '100%' } } as const;
const TOLLS = { min: 0, max: 100_000, precision: 2, decimalSeparator: ',', suffix: '€', style: { width: '100%' } } as const;

/** Retour : mode et, en retour chargé, km du chargement ramené (clé de répartition). */
function ReturnFields({ span }: { span: number }) {
  const mode = Form.useWatch('returnMode') as ReturnMode | undefined;
  return (
    <>
      <Col span={span}>
        <Form.Item name="returnMode" label="Retour" extra={RETURN_MODES[mode ?? 'VIDE'].help}><Select options={RETURN_OPTIONS} /></Form.Item>
      </Col>
      {mode === 'CHARGE' && (
        <Col span={span}>
          <Form.Item name="returnLoadedKm" label="Km du chargement au retour" extra="Vide : autant que l’aller (le coût est alors partagé en deux)."><InputNumber {...KM} /></Form.Item>
        </Col>
      )}
    </>
  );
}

/** Calcul de trajet à reprendre : seulement pour qui peut les lire (comptabilité, administration). Le formulaire lui passe sa valeur, comme à tout champ. */
function CalculationSelect(props: SelectProps<string>) {
  const { data, isFetching } = useApi<CalculationRow[]>('/cost/calculations', { params: { limit: 200 } });
  return (
    <Select allowClear showSearch={{ optionFilterProp: 'label' }} loading={isFetching} placeholder="Aucun" style={{ width: '100%' }} {...props}
      options={data?.map((c) => ({ value: c.id, label: `${c.label ?? `${c.origin} → ${c.destination}`} · ${dateTime(c.createdAt)}` }))} />
  );
}

/** Transport prévu, dans le formulaire de mission. `origin` et `destination` : les adresses, pour proposer les km par itinéraire. */
export function PlannedFields({ origin = '', destination = '' }: { origin?: string; destination?: string }) {
  const calculations = useCan('COMPTA');
  return (
    <>
      <Col span={24}>
        <strong>Transport prévu</strong>
        <div className="muted" style={{ marginBottom: 8 }}>Pour le résultat de gestion : kilomètres de l’aller, jours mobilisés et péages de tout le trajet. Le retour est ajouté selon le mode choisi. Les kilomètres réels, relevés au GPS à la livraison, priment sur ces valeurs.</div>
      </Col>
      <Col span={8}>
        <RouteKm name="plannedKm" sourceName="plannedKmSource" label="Kilomètres de l’aller" origin={origin} destination={destination}
          render={(props) => <InputNumber {...KM} {...props} />} />
      </Col>
      <Col span={8}><Form.Item name="plannedDays" label="Jours" extra="Retour compris. 0 si la journée est déjà comptée dans une autre mission."><InputNumber {...DAYS} /></Form.Item></Col>
      <Col span={8}><Form.Item name="plannedTolls" label="Péages et frais" extra="À saisir : les péages ne sont pas calculés par itinéraire."><InputNumber {...TOLLS} /></Form.Item></Col>
      <ReturnFields span={12} />
      {calculations && (
        <Col span={24}>
          <Form.Item name="costCalculationId" label="Reprendre un calcul de trajet (facultatif)" extra="Les valeurs laissées vides ci-dessus sont reprises du calcul : kilomètres de l’aller, jours, péages et frais, et le mode de retour.">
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
      returnMode: values.returnMode ?? 'VIDE', returnLoadedKm: values.returnMode === 'CHARGE' ? (values.returnLoadedKm ?? null) : null,
      plannedKm: values.plannedKm ?? null,
      // Des km inchangés gardent leur origine ; des km modifiés ici sont « saisis »
      plannedKmSource: values.plannedKm == null ? null : values.plannedKm === mission.plannedKm ? (mission.plannedKmSource ?? 'MANUAL') : 'MANUAL',
      plannedDays: values.plannedDays ?? null, plannedTollsCents: toCents(plannedTolls),
      actualKm: values.actualKm ?? null, actualDays: values.actualDays ?? null, actualDriverDays: values.actualDriverDays ?? null, actualTollsCents: toCents(actualTolls),
      loadingMeters: values.loadingMeters ?? null,
    }), 'Transport corrigé');
  return (
    <FormModal<Partial<FormValues>> title={`Transport de ${mission.reference}`} open onClose={onClose} pending={pending} width={640} initialValues={transportForm(mission)} onSubmit={save}>
      <p className="muted" style={{ marginTop: 0 }}>
        Le calcul prend le réel s’il existe, sinon le prévu, valeur par valeur. Un champ vidé redevient « non renseigné ».
        {calculations && mission.costCalculationId && ' Cette mission est reliée à un calcul de trajet.'}
      </p>
      {mission.gpsPartialKm != null && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} title={`Le GPS a été coupé en route : ${mission.gpsPartialKm} km relevés seulement`}
          description={mission.plannedKm == null ? 'Saisissez les kilomètres réels : sans eux, la mission n’est pas chiffrée.' : 'Les kilomètres prévus sont comptés à la place. Saisissez les kilomètres réels de l’aller pour confirmer.'} />
      )}
      <Row gutter={16} className="side-by-side">
        <Col span={12}><strong>Prévu</strong></Col>
        <Col span={12}><strong>Réel</strong> <span className="muted">(GPS à la livraison)</span></Col>
        <Col span={12}>
          <Form.Item name="plannedKm" label="Kilomètres de l’aller" extra={mission.plannedKmSource ? `Origine : ${KM_SOURCE_LABEL[mission.plannedKmSource]}${mission.plannedKmSource === 'ROUTE' ? ' (estimation)' : ''}` : undefined}>
            <InputNumber {...KM} />
          </Form.Item>
        </Col>
        <Col span={12}><Form.Item name="actualKm" label="Kilomètres de l’aller"><InputNumber {...KM} /></Form.Item></Col>
        <Col span={12}><Form.Item name="plannedDays" label="Jours"><InputNumber {...DAYS} /></Form.Item></Col>
        <Col span={12}><Form.Item name="actualDays" label="Jours" extra="Vide : les jours prévus sont comptés."><InputNumber {...DAYS} /></Form.Item></Col>
        <Col span={12}><Form.Item name="plannedTolls" label="Péages et frais"><InputNumber {...TOLLS} /></Form.Item></Col>
        <Col span={12}><Form.Item name="actualTolls" label="Péages et frais"><InputNumber {...TOLLS} /></Form.Item></Col>
        <Col span={12}>
          <Form.Item name="loadingMeters" label="Mètres de plancher (MPL)" extra="Partagent le coût d’un chargement groupé. Corrigeables même après la livraison."><InputNumber {...METERS} /></Form.Item>
        </Col>
        <Col span={12}>
          <Form.Item name="actualDriverDays" label="Jours du conducteur" extra="Vide : les mêmes que ceux du camion. À remplir si deux conducteurs se sont relayés, ou si le conducteur a changé de camion dans la journée."><InputNumber {...DAYS} /></Form.Item>
        </Col>
        <ReturnFields span={24} />
      </Row>
    </FormModal>
  );
}
