import { Col, Form, Input, Row, Select } from 'antd';
import { DRIVER_STATUS, options } from '../labels';
import { DayPicker, required } from './ui';

export default function DriverFields({ withStatus }: { withStatus?: boolean }) {
  return (
    <Row gutter={16}>
      <Col span={12}><Form.Item name="lastName" label="Nom" rules={required}><Input maxLength={80} /></Form.Item></Col>
      <Col span={12}><Form.Item name="firstName" label="Prénom" rules={required}><Input maxLength={80} /></Form.Item></Col>
      <Col span={12}>
        <Form.Item name="email" label="E-mail (identifiant)" rules={[...required, { type: 'email', message: 'Adresse invalide' }]}><Input /></Form.Item>
      </Col>
      <Col span={12}><Form.Item name="phone" label="Téléphone"><Input maxLength={30} /></Form.Item></Col>
      <Col span={12}><Form.Item name="employeeNo" label="Matricule"><Input maxLength={30} /></Form.Item></Col>
      <Col span={12}><Form.Item name="contractType" label="Type de contrat"><Input maxLength={40} placeholder="CDI, CDD, intérim" /></Form.Item></Col>
      <Col span={12}><Form.Item name="birthDate" label="Date de naissance"><DayPicker /></Form.Item></Col>
      <Col span={12}><Form.Item name="hiredAt" label="Date d'entrée"><DayPicker /></Form.Item></Col>
      <Col span={24}><Form.Item name="address" label="Adresse"><Input maxLength={300} /></Form.Item></Col>
      {withStatus && (
        <Col span={12}><Form.Item name="leftOn" label="Date de sortie" extra="Dernier jour du contrat, congés compris. Les droits à congés s’arrêtent ce jour-là."><DayPicker /></Form.Item></Col>
      )}
      {withStatus && (
        <Col span={12}>
          <Form.Item name="status" label="Statut" extra="Un conducteur suspendu ou sorti ne peut plus se connecter." rules={required}>
            <Select options={options(DRIVER_STATUS)} />
          </Form.Item>
        </Col>
      )}
    </Row>
  );
}
