import { Alert, Button, Col, Flex, Form, Input, InputNumber, Row } from 'antd';
import { useSearchParams } from 'react-router';
import { api, changed, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { Loaded, PageHeader, PageTabs, Section } from '../components/ui';
import { RATING_CRITERIA, RATING_CRITERION } from '../labels';
import type { RatingCoefficients } from '../types';
import SettingsPanel from '../cost/SettingsPanel';
import ChecklistsTab from '../settings/ChecklistsTab';
import DocumentsTab from '../settings/DocumentsTab';
import ExpenseCategoriesTab from '../settings/ExpenseCategoriesTab';
import PrivacyTab from '../settings/PrivacyTab';
import RemindersTab from '../settings/RemindersTab';
import TemplatesTab from '../settings/TemplatesTab';
import UsersTab from '../settings/UsersTab';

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
      <PageTabs
        activeKey={admin ? (search.get('onglet') ?? 'societe') : 'prix-de-revient'}
        onChange={(onglet) => setSearch({ onglet }, { replace: true })}
        items={[
          ...(admin ? [
            { key: 'societe', label: 'Société', children: <CompanyTab /> },
            { key: 'utilisateurs', label: 'Utilisateurs et rôles', children: <UsersTab /> },
            { key: 'documents', label: 'Documents', children: <DocumentsTab /> },
            { key: 'frais', label: 'Frais', children: <ExpenseCategoriesTab /> },
            { key: 'etats-des-lieux', label: 'États des lieux', children: <ChecklistsTab /> },
            { key: 'modeles', label: 'Modèles de documents', children: <TemplatesTab /> },
            { key: 'relances', label: 'Relances', children: <RemindersTab /> },
            { key: 'notation', label: 'Notation', children: <RatingTab /> },
            { key: 'donnees', label: 'Données personnelles', children: <PrivacyTab /> },
          ] : []),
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
  const opened = Object.fromEntries(FIELDS.map(({ name }) => [name, company[name] === TO_COMPLETE ? '' : company[name]]));
  const missing = FIELDS.filter(({ name }) => company[name] === TO_COMPLETE);
  return (
    <Section title="Société">
      {missing.length > 0 && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }}
          title={`À compléter avant toute vraie facture : ${missing.map((f) => f.label).join(', ')}`} />
      )}
      <Form layout="vertical" initialValues={opened}
        onFinish={(values: Company) => void run(() => api.patch('/settings/company', changed(opened, values)), 'Société enregistrée')}>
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

function RatingTab() {
  const query = useApi<RatingCoefficients>('/ratings/coefficients');
  return <Loaded query={query}>{(coefficients) => <RatingForm key={JSON.stringify(coefficients)} coefficients={coefficients} />}</Loaded>;
}

/** Poids de chaque critère dans la note globale. Les notes déjà saisies gardent leurs coefficients jusqu'à leur prochaine correction. */
function RatingForm({ coefficients }: { coefficients: RatingCoefficients }) {
  const { run, pending } = useAction();
  return (
    <Section title="Notation mensuelle : coefficients">
      <Form layout="vertical" initialValues={coefficients} onFinish={(values: RatingCoefficients) => void run(() => api.put('/settings/ratingCoefficients', { coefficients: values }), 'Coefficients enregistrés')}>
        <p style={{ marginTop: 0 }}>
          Note globale = somme(note × coefficient) / somme des coefficients, arrondie au dixième. Un coefficient de 0 ignore le critère ; au moins un doit être supérieur à zéro.
        </p>
        <Form.Item noStyle shouldUpdate>
          {({ getFieldsValue }) => {
            const values = getFieldsValue() as Partial<Record<string, number>>;
            const total = RATING_CRITERIA.reduce((sum, c) => sum + (values[c] ?? 0), 0);
            return (
              <Row gutter={16}>
                {RATING_CRITERIA.map((criterion) => (
                  <Col key={criterion} xs={24} md={8}>
                    <Form.Item name={criterion} label={RATING_CRITERION[criterion]} rules={[{ required: true, message: 'Un coefficient de 0 à 10' }]}
                      extra={total > 0 ? `${Math.round(((values[criterion] ?? 0) / total) * 100)} % de la note globale` : undefined}>
                      <InputNumber min={0} max={10} step={0.5} precision={2} decimalSeparator="," style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                ))}
              </Row>
            );
          }}
        </Form.Item>
        <Flex gap="small"><Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button></Flex>
      </Form>
    </Section>
  );
}
