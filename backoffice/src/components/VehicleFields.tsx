import { Col, Form, Input, InputNumber, Row, Select } from 'antd';
import { options, VEHICLE_STATUS } from '../labels';
import { DayPicker, required } from './ui';

export type VehicleKind = 'trucks' | 'trailers';
export const VEHICLE_TEXT = {
  trucks: { one: 'camion', title: 'Camions', create: 'Nouveau camion', path: '/camions', code: 'T-4521' },
  trailers: { one: 'remorque', title: 'Remorques', create: 'Nouvelle remorque', path: '/remorques', code: 'R-1180' },
};

const Kilometers = (props: object) => <InputNumber {...props} min={0} max={9_999_999} precision={0} suffix="km" style={{ width: '100%' }} />;

export default function VehicleFields({ kind }: { kind: VehicleKind }) {
  const truck = kind === 'trucks';
  return (
    <Row gutter={16}>
      <Col span={12}><Form.Item name="code" label="N° de parc" rules={required}><Input maxLength={20} placeholder={VEHICLE_TEXT[kind].code} /></Form.Item></Col>
      <Col span={12}><Form.Item name="plate" label="Immatriculation" rules={required}><Input maxLength={20} placeholder="AB-123-CD" /></Form.Item></Col>
      <Col span={12}><Form.Item name="brand" label="Marque" rules={truck ? required : []}><Input maxLength={60} /></Form.Item></Col>
      <Col span={12}>
        {truck
          ? <Form.Item name="model" label="Modèle" rules={required}><Input maxLength={60} /></Form.Item>
          : <Form.Item name="kind" label="Type" rules={required}><Input maxLength={60} placeholder="Tautliner, frigo, benne" /></Form.Item>}
      </Col>
      {!truck && <Col span={12}><Form.Item name="usefulLengthM" label="Longueur utile" rules={required} initialValue={13.6} extra="13,60 m pour une semi standard : sert au taux de remplissage."><InputNumber min={1} max={30} precision={2} decimalSeparator="," suffix="m" style={{ width: '100%' }} /></Form.Item></Col>}
      <Col span={12}><Form.Item name="vin" label="VIN"><Input maxLength={30} /></Form.Item></Col>
      <Col span={12}><Form.Item name="firstRegisteredAt" label="Mise en circulation"><DayPicker /></Form.Item></Col>
      {truck && <Col span={12}><Form.Item name="mileageKm" label="Kilométrage" rules={required}><Kilometers /></Form.Item></Col>}
      {truck && <Col span={12}><Form.Item name="nextMaintenanceKm" label="Prochaine maintenance (km)"><Kilometers /></Form.Item></Col>}
      <Col span={12}><Form.Item name="nextMaintenanceAt" label="Prochaine maintenance (date)"><DayPicker /></Form.Item></Col>
      <Col span={12}><Form.Item name="status" label="Statut" rules={required}><Select options={options(VEHICLE_STATUS)} /></Form.Item></Col>
    </Row>
  );
}
