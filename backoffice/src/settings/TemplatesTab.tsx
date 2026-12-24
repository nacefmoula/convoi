import { Button, Flex, Form, Input } from 'antd';
import { api, changed, useAction, useApi } from '../api';
import { Loaded, Section } from '../components/ui';
import type { TemplateKey, TemplateSettings } from '../types';

const FIELDS: { key: TemplateKey; label: string; rows: number; extra: string }[] = [
  { key: 'invoiceFooter', label: 'Pied de page des factures', rows: 5, extra: 'Mentions de règlement imprimées sous les totaux, une ligne par paragraphe. Les pénalités de retard, l’indemnité de recouvrement et l’escompte restent obligatoires.' },
  { key: 'quoteFooter', label: 'Pied de page des devis', rows: 3, extra: 'Texte libre sous les totaux d’un devis (conditions de paiement, validité…). Vide : rien n’est ajouté.' },
  { key: 'invoiceEmail', label: 'Message d’envoi de la facture', rows: 6, extra: 'Texte de l’e-mail qui accompagne la facture ou l’avoir. Il peut toujours être modifié au moment de l’envoi.' },
];

/** Modèles de documents (version minimale). Les factures déjà émises gardent leur PDF d'origine. */
export default function TemplatesTab() {
  const query = useApi<TemplateSettings>('/settings/templates');
  return <Loaded query={query}>{(templates) => <TemplatesForm key={JSON.stringify(templates.values)} templates={templates} />}</Loaded>;
}

function TemplatesForm({ templates }: { templates: TemplateSettings }) {
  const { run, pending } = useAction();
  const [form] = Form.useForm<Record<TemplateKey, string>>();
  return (
    <Section title="Modèles de documents">
      <Form form={form} layout="vertical" initialValues={templates.values} onFinish={(values) => void run(() => api.put('/settings/templates', changed(templates.values, values)), 'Modèles enregistrés')}>
        {FIELDS.map(({ key, label, rows, extra }) => (
          <Form.Item key={key} label={label} htmlFor={key} extra={extra}>
            <Form.Item name={key} noStyle><Input.TextArea rows={rows} maxLength={key === 'invoiceEmail' ? 3000 : 2000} showCount /></Form.Item>
            <Flex gap={8} wrap align="center" style={{ marginTop: 8 }}>
              <span className="muted">Variables :</span>
              {Object.entries(templates.variables[key]).map(([name, help]) => <code key={name} title={help}>{`{${name}}`}</code>)}
              <Button size="small" type="link" onClick={() => form.setFieldValue(key, templates.defaults[key])}>Remettre le texte d’origine</Button>
            </Flex>
          </Form.Item>
        ))}
        <Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button>
      </Form>
    </Section>
  );
}
