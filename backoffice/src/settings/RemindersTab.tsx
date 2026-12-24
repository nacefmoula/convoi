import { Alert, Button, Col, Flex, Form, Input, InputNumber, Row, Switch } from 'antd';
import { api, useAction, useApi } from '../api';
import { Loaded, required, Section } from '../components/ui';
import type { ReminderSettings } from '../types';

interface Response {
  values: ReminderSettings;
  defaults: ReminderSettings;
  variables: Record<string, string>;
}

/** Relances des factures : délais, textes, taux des pénalités et envoi automatique (administrateur). */
export default function RemindersTab() {
  const query = useApi<Response>('/settings/reminders');
  return <Loaded query={query}>{(data) => <RemindersForm key={JSON.stringify(data.values)} data={data} />}</Loaded>;
}

function RemindersForm({ data }: { data: Response }) {
  const { run, pending } = useAction();
  const [form] = Form.useForm<ReminderSettings>();
  const automatic = Form.useWatch('automatic', form);
  const save = ({ levels, ...values }: ReminderSettings) =>
    run(() => api.put('/settings/reminders', { ...values, levels: levels.map(({ days, subject, body }, i) => ({ level: i + 1, days, subject, body })) }), 'Relances enregistrées');
  return (
    <Form form={form} layout="vertical" initialValues={data.values} onFinish={(values) => void save(values)}>
      <Section title="Relances des factures">
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item name="automatic" label="Envoi automatique" valuePropName="checked" extra="Désactivé : le bureau relit et valide chaque relance. Activé : rappel, relance et relance ferme partent seuls, les jours ouvrés de 8 h à 18 h. La mise en demeure n’est jamais envoyée.">
              <Switch />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="penaltyRate" label="Taux annuel des pénalités de retard" rules={required} extra="À valider avec l’expert-comptable. Par défaut : taux de la BCE au 1er juillet 2026 (2,40 %) + 10 points. Le calcul est indicatif et n’est ajouté que si le bureau le choisit.">
              <InputNumber min={0} max={30} precision={2} decimalSeparator="," suffix="%" style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        {automatic && <Alert type="warning" showIcon title="Les clients recevront ces messages sans relecture. Vérifiez les textes ci-dessous." />}
      </Section>
      {data.values.levels.map(({ level, name }, i) => (
        <Section key={level} title={`${level}. ${name}${level === 4 ? ' (projet en PDF)' : ''}`} extra={<Button size="small" type="link" onClick={() => form.setFieldsValue({ levels: data.values.levels.map((_, k) => (k === i ? data.defaults.levels[i] : form.getFieldValue(['levels', k]) as ReminderSettings['levels'][number])) })}>Remettre le texte d’origine</Button>}>
          <Row gutter={16}>
            <Col xs={24} md={6}><Form.Item name={['levels', i, 'days']} label="Jours de retard" rules={required}><InputNumber min={1} max={365} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={24} md={18}><Form.Item name={['levels', i, 'subject']} label="Objet" rules={required}><Input maxLength={200} /></Form.Item></Col>
          </Row>
          <Form.Item name={['levels', i, 'body']} label="Texte" rules={required} style={{ marginBottom: 0 }}><Input.TextArea autoSize={{ minRows: 5, maxRows: 14 }} maxLength={3000} /></Form.Item>
        </Section>
      ))}
      <Section>
        <Flex gap={8} wrap align="center" style={{ marginBottom: 16 }}>
          <span className="muted">Variables :</span>
          {Object.entries(data.variables).map(([key, help]) => <code key={key} title={help}>{`{${key}}`}</code>)}
        </Flex>
        <Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button>
      </Section>
    </Form>
  );
}
