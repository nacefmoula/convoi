import { Alert, Button, Col, Form, InputNumber, Row } from 'antd';
import { Link } from 'react-router';
import { api, useAction, useApi } from '../api';
import { Loaded, required, Section } from '../components/ui';
import { day } from '../format';

interface Retention {
  auditMonths: number;
  connectionMonths: number;
  sosPositionMonths: number;
  departedDriverMonths: number;
}
interface Response {
  settings: Retention;
  due: { id: string; firstName: string; lastName: string; leftOn: string }[];
}

const FIELDS: { name: keyof Retention; label: string; extra: string; min: number; max: number }[] = [
  { name: 'connectionMonths', label: 'Connexions et adresses IP', min: 4, max: 36, extra: 'Effacées du journal ensuite. Au moins 4 mois, pour reconnaître les adresses habituelles.' },
  { name: 'auditMonths', label: 'Journal d’audit', min: 12, max: 120, extra: 'Qui a modifié quoi, et quand. Les lignes plus anciennes sont supprimées.' },
  { name: 'sosPositionMonths', label: 'Position d’un SOS', min: 2, max: 60, extra: 'Comptée après la clôture du SOS. L’alerte reste, sans le lieu.' },
  { name: 'departedDriverMonths', label: 'Conducteur parti', min: 0, max: 120, extra: 'Passé ce délai, sa fiche apparaît ci-dessous pour être anonymisée. Rien n’est effacé tout seul.' },
];

/** Données personnelles : durées de conservation (effacement automatique chaque nuit) et conducteurs partis à anonymiser. */
export default function PrivacyTab() {
  const query = useApi<Response>('/settings/retention');
  return <Loaded query={query}>{(data) => <PrivacyForm key={JSON.stringify(data.settings)} data={data} />}</Loaded>;
}

function PrivacyForm({ data }: { data: Response }) {
  const { run, pending } = useAction();
  return (
    <>
      <Section title="Durées de conservation">
        <Alert type="info" showIcon style={{ marginBottom: 16 }} title="Valeurs prudentes proposées par défaut, à valider avec un conseil en protection des données." description="L’effacement se fait tout seul, une fois par jour. Les positions GPS du service sont toujours effacées après 60 jours." />
        <Form layout="vertical" initialValues={data.settings} onFinish={(values: Retention) => void run(() => api.put('/settings/retention', values), 'Durées enregistrées')}>
          <Row gutter={16}>
            {FIELDS.map(({ name, label, extra, min, max }) => (
              <Col key={name} xs={24} md={12}>
                <Form.Item name={name} label={label} extra={extra} rules={required}><InputNumber min={min} max={max} precision={0} suffix="mois" style={{ width: '100%' }} /></Form.Item>
              </Col>
            ))}
          </Row>
          <Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button>
        </Form>
      </Section>
      <Section title="Conducteurs partis à anonymiser">
        {data.due.length === 0 ? <span className="muted">Aucun pour l’instant.</span> : (
          <>
            <p style={{ marginTop: 0 }}>Leur durée de conservation est écoulée. Ouvrez la fiche, puis le menu « … » et « Anonymiser ».</p>
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              {data.due.map((d) => <li key={d.id}><Link to={`/conducteurs/${d.id}`}>{d.firstName} {d.lastName}</Link> <span className="muted">parti le {day(d.leftOn)}</span></li>)}
            </ul>
          </>
        )}
      </Section>
    </>
  );
}
