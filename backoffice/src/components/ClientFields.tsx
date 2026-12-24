import { Col, Form, type FormRule, Input, InputNumber, Row, Switch } from 'antd';
import { emptyToNull } from '../api';
import { validSiret } from '../siret';
import type { Client } from '../types';
import { required } from './ui';

export const clientBody = (values: Partial<Client>) => emptyToNull({ ...values, country: values.country?.toUpperCase() });

/** Un avertissement seulement : le client est enregistré quand même. */
export const siretWarning: FormRule = {
  warningOnly: true,
  validator: (_, value?: string | null) => (/^(\s*\d){14}\s*$/.test(value ?? '') && !validSiret(value!) ? Promise.reject(new Error('Ce numéro semble faux : relisez-le')) : Promise.resolve()),
};

/** Délai de paiement : 30 jours au plus pour le transport routier de marchandises (Code de commerce). */
export const PaymentTerms = (props: object) => <InputNumber {...props} min={0} max={30} precision={0} suffix="jours" style={{ width: '100%' }} />;

export default function ClientFields({ withActive }: { withActive?: boolean }) {
  return (
    <Row gutter={16}>
      <Col span={24}><Form.Item name="name" label="Raison sociale" rules={required}><Input maxLength={200} /></Form.Item></Col>
      <Col span={24}><Form.Item name="address" label="Adresse" rules={required}><Input maxLength={200} /></Form.Item></Col>
      <Col span={7}><Form.Item name="postalCode" label="Code postal" rules={required}><Input maxLength={12} /></Form.Item></Col>
      <Col span={12}><Form.Item name="city" label="Ville" rules={required}><Input maxLength={100} /></Form.Item></Col>
      <Col span={5}><Form.Item name="country" label="Pays" rules={[{ required: true, pattern: /^[A-Za-z]{2}$/, message: '2 lettres' }]}><Input maxLength={2} /></Form.Item></Col>
      <Col span={12}><Form.Item name="siret" label="SIRET" rules={[{ pattern: /^(\s*\d){14}\s*$/, message: '14 chiffres' }, siretWarning]}><Input /></Form.Item></Col>
      <Col span={12}><Form.Item name="vatNumber" label="N° TVA"><Input /></Form.Item></Col>
      <Col span={12}><Form.Item name="contactName" label="Contact"><Input maxLength={100} /></Form.Item></Col>
      <Col span={12}><Form.Item name="phone" label="Téléphone"><Input maxLength={30} /></Form.Item></Col>
      <Col span={12}><Form.Item name="email" label="E-mail (factures et devis)" rules={[{ type: 'email', message: 'Adresse invalide' }]}><Input /></Form.Item></Col>
      <Col span={12}><Form.Item name="paymentTermsDays" label="Délai de paiement (30 maximum)" rules={required}><PaymentTerms /></Form.Item></Col>
      {withActive && <Col span={24}><Form.Item name="isActive" label="Client actif" valuePropName="checked"><Switch /></Form.Item></Col>}
    </Row>
  );
}
