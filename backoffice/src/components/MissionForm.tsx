import { Col, Form, Input, InputNumber, Row } from 'antd';
import { api, emptyToNull, useAction } from '../api';
import type { Mission } from '../types';
import { ClientSelect, DriverSelect } from './selects';
import { PlannedFields, plannedBody, transportForm } from './Transport';
import { FormModal, InstantPicker, required } from './ui';

/** Création ou modification d'une mission. */
export default function MissionForm({ mission, onClose }: { mission?: Mission; onClose: () => void }) {
  const { run, pending } = useAction();
  const save = (values: object) => {
    // Péages saisis en euros, envoyés en centimes ; un champ vidé n'est pas envoyé comme une valeur
    const body = emptyToNull(plannedBody(values));
    return mission
      ? run(() => api.patch(`/missions/${mission.id}`, body), 'Mission modifiée')
      : run(() => api.post('/missions', body), 'Mission créée');
  };
  return (
    <FormModal title={mission ? `Modifier ${mission.reference}` : 'Nouvelle mission'} open onClose={onClose} pending={pending} width={720} initialValues={mission && { ...mission, loadingMeters: mission.loadingMeters == null ? undefined : Number(mission.loadingMeters), ...transportForm(mission) }} onSubmit={save}>
      <Row gutter={16}>
        <Col span={mission ? 24 : 12}><Form.Item name="clientId" label="Client" rules={required}><ClientSelect /></Form.Item></Col>
        {!mission && <Col span={12}><Form.Item name="driverId" label="Conducteur (facultatif)"><DriverSelect /></Form.Item></Col>}
        <Col span={10}><Form.Item name="pickupAddress" label="Adresse d'enlèvement" rules={required}><Input maxLength={200} /></Form.Item></Col>
        <Col span={6}><Form.Item name="pickupCity" label="Ville" rules={required}><Input maxLength={200} /></Form.Item></Col>
        <Col span={8}><Form.Item name="pickupAt" label="Enlèvement le" rules={required}><InstantPicker /></Form.Item></Col>
        <Col span={10}><Form.Item name="deliveryAddress" label="Adresse de livraison" rules={required}><Input maxLength={200} /></Form.Item></Col>
        <Col span={6}><Form.Item name="deliveryCity" label="Ville" rules={required}><Input maxLength={200} /></Form.Item></Col>
        <Col span={8}>
          <Form.Item name="deliveryAt" label="Livraison le" dependencies={['pickupAt']}
            rules={[...required, ({ getFieldValue }) => ({
              validator: (_, value?: string) =>
                value && getFieldValue('pickupAt') && value < getFieldValue('pickupAt')
                  ? Promise.reject(new Error("La livraison précède l'enlèvement"))
                  : Promise.resolve(),
            })]}>
            <InstantPicker />
          </Form.Item>
        </Col>
        <Col span={12}><Form.Item name="pickupContactName" label="Contact au chargement"><Input maxLength={100} /></Form.Item></Col>
        <Col span={12}><Form.Item name="pickupContactPhone" label="Téléphone (chargement)" rules={[{ pattern: /^\+?[0-9 ().-]{6,20}$/, message: 'Numéro invalide' }]}><Input maxLength={20} inputMode="tel" /></Form.Item></Col>
        <Col span={12}><Form.Item name="deliveryContactName" label="Contact à la livraison"><Input maxLength={100} /></Form.Item></Col>
        <Col span={12}><Form.Item name="deliveryContactPhone" label="Téléphone (livraison)" rules={[{ pattern: /^\+?[0-9 ().-]{6,20}$/, message: 'Numéro invalide' }]}><Input maxLength={20} inputMode="tel" /></Form.Item></Col>
        <Col span={12}><Form.Item name="goods" label="Marchandise"><Input maxLength={200} /></Form.Item></Col>
        <Col span={6}><Form.Item name="weightKg" label="Poids"><InputNumber min={0} max={60000} precision={0} suffix="kg" style={{ width: '100%' }} /></Form.Item></Col>
        <Col span={6}><Form.Item name="loadingMeters" label="Plancher (MPL)" tooltip="Mètres de plancher : longueur occupée dans la remorque (MPL). Facultatif : repris sur le devis, la lettre de voiture et la facture."><InputNumber min={0.01} max={99.99} precision={2} decimalSeparator="," suffix="m" style={{ width: '100%' }} /></Form.Item></Col>
        <Col span={24}><Form.Item name="instructions" label="Consignes"><Input.TextArea rows={3} maxLength={1000} /></Form.Item></Col>
        <PlannedWithAddresses />
      </Row>
    </FormModal>
  );
}

/** Transport prévu : les adresses saisies plus haut servent à proposer les km par itinéraire. */
function PlannedWithAddresses() {
  const pickupAddress = (Form.useWatch('pickupAddress') as string | undefined) ?? '';
  const pickupCity = (Form.useWatch('pickupCity') as string | undefined) ?? '';
  const deliveryAddress = (Form.useWatch('deliveryAddress') as string | undefined) ?? '';
  const deliveryCity = (Form.useWatch('deliveryCity') as string | undefined) ?? '';
  const join = (address: string, city: string) => [address.trim(), city.trim()].filter(Boolean).join(', ');
  return <PlannedFields origin={join(pickupAddress, pickupCity)} destination={join(deliveryAddress, deliveryCity)} />;
}
