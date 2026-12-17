import { Alert, Button, Col, Form, Input, Row, Tabs } from 'antd';
import { useSearchParams } from 'react-router';
import { api, emptyToNull, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { Loaded, PageHeader, Section } from '../components/ui';
import SettingsPanel from '../cost/SettingsPanel';

const TO_COMPLETE = 'À COMPLÉTER';

const FIELDS: { name: string; label: string; span?: number; extra?: string }[] = [
  { name: 'name', label: 'Raison sociale' },
  { name: 'legalForm', label: 'Forme juridique' },
  { name: 'capital', label: 'Capital social', extra: 'Exemple : 10 000 €' },
  { name: 'siret', label: 'SIRET', extra: '14 chiffres' },
  { name: 'rcs', label: 'RCS' },
  { name: 'vatNumber', label: 'N° TVA intracommunautaire' },
  { name: 'address', label: 'Adresse' },
  { name: 'postalCode', label: 'Code postal' },
  { name: 'city', label: 'Ville' },
  { name: 'website', label: 'Site web' },
  { name: 'iban', label: 'IBAN' },
  { name: 'bic', label: 'BIC' },
  { name: 'latePenalty', label: 'Pénalités de retard', span: 24, extra: "Taux et conditions, à valider avec le comptable" },
  { name: 'discountTerms', label: 'Escompte pour paiement anticipé', span: 12 },
  { name: 'recoveryFee', label: 'Indemnité forfaitaire de recouvrement', span: 12 },
];

type Company = Record<string, string>;

/**
 * Paramètres : bloc société (administrateur seulement), imprimé sur les devis et les factures,
 * et paramètres du prix de revient (administrateur et comptabilité).
 */
export default function SettingsPage() {
  const admin = useCan();
  const [search, setSearch] = useSearchParams(); // l'onglet ouvert est dans l'adresse
  return (
    <>
      <PageHeader title="Paramètres" />
      <Tabs
        activeKey={admin ? (search.get('onglet') ?? 'societe') : 'prix-de-revient'}
        onChange={(onglet) => setSearch({ onglet }, { replace: true })}
        items={[
          ...(admin ? [{ key: 'societe', label: 'Société', children: <CompanyTab /> }] : []),
          { key: 'prix-de-revient', label: 'Prix de revient', children: <SettingsPanel /> },
        ]}
      />
    </>
  );
}

function CompanyTab() {
  const query = useApi<Company>('/settings/company');
  return <Loaded query={query}>{(company) => <CompanyForm key={JSON.stringify(company)} company={company} />}</Loaded>;
}

function CompanyForm({ company }: { company: Company }) {
  const { run, pending } = useAction();
  const missing = FIELDS.filter(({ name }) => company[name] === TO_COMPLETE);
  return (
    <Section title="Société">
      {missing.length > 0 && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }}
          title={`À compléter avant toute vraie facture : ${missing.map((f) => f.label).join(', ')}`} />
      )}
      <Form layout="vertical" initialValues={Object.fromEntries(FIELDS.map(({ name }) => [name, company[name] === TO_COMPLETE ? '' : company[name]]))}
        onFinish={(values: Company) => void run(() => api.patch('/settings/company', emptyToNull(values)), 'Société enregistrée')}>
        <Row gutter={16}>
          {FIELDS.map(({ name, label, span = 8, extra }) => (
            <Col key={name} xs={24} md={span}>
              <Form.Item name={name} label={label} extra={extra}><Input placeholder={TO_COMPLETE} /></Form.Item>
            </Col>
          ))}
        </Row>
        <p>Ces informations figurent sur les prochains devis et factures. Une facture déjà émise garde son PDF d'origine.</p>
        <Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button>
      </Form>
    </Section>
  );
}
