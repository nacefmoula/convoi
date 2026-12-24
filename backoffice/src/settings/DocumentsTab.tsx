import { Alert, Button, Checkbox, Flex, Select, Switch } from 'antd';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { Loaded, ScrollTable, Section } from '../components/ui';
import type { DocumentSettings, DocumentTypeSetting } from '../types';

const DAYS = [120, 90, 60, 45, 30, 15, 7, 3, 1, 0];
const sortDays = (list: number[]) => [...new Set(list)].sort((a, b) => b - a);
const dayOptions = DAYS.map((value) => ({ value, label: value === 0 ? 'Jour J' : `J-${value}` }));

interface Row extends DocumentTypeSetting {
  /** Le type garde les seuils par défaut. */
  useDefault: boolean;
}

/** Seuils d'alerte d'échéance et blocage du démarrage du service, par type de document conducteur. */
export default function DocumentsTab() {
  const query = useApi<DocumentSettings>('/settings/documents');
  return <Loaded query={query}>{(settings) => <DocumentsForm key={JSON.stringify(settings)} settings={settings} />}</Loaded>;
}

function DocumentsForm({ settings }: { settings: DocumentSettings }) {
  const { run, pending } = useAction();
  const [defaults, setDefaults] = useState(settings.defaults);
  const [rows, setRows] = useState<Row[]>(settings.types.map((t) => ({ ...t, useDefault: !t.custom })));
  const change = (type: string, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.type === type ? { ...r, ...patch } : r)));
  const invalid = defaults.length === 0 || rows.some((r) => !r.useDefault && r.thresholds.length === 0);

  const save = () =>
    run(
      () => api.put('/settings/documents', {
        defaults: sortDays(defaults),
        types: rows.map((r) => ({ type: r.type, thresholds: r.useDefault ? null : sortDays(r.thresholds), blocking: r.blocking })),
      }),
      'Réglages des documents enregistrés',
    );

  return (
    <Section title="Documents : alertes et blocage">
      <p style={{ marginTop: 0 }}>
        Une alerte est ouverte à chaque palier atteint avant l’échéance d’un document (permis, carte conducteur, FCO…). Le jour J alerte toujours.
        Un document expiré donne une alerte ; il n’empêche de démarrer le service que si le blocage est activé pour son type.
      </p>
      <Flex vertical gap={4} style={{ marginBottom: 16 }}>
        <strong id="seuils-defaut">Seuils par défaut</strong>
        <Select mode="multiple" aria-labelledby="seuils-defaut" style={{ maxWidth: 520 }} options={dayOptions} value={defaults}
          onChange={(value: number[]) => setDefaults(sortDays(value))} />
      </Flex>
      <ScrollTable<Row>
        rowKey="type"
        size="middle"
        pagination={false}
        dataSource={rows}
        scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Type de document', render: (_, r) => <strong>{r.label}</strong> },
          {
            title: 'Seuils d’alerte',
            render: (_, r) => (
              <Flex vertical gap={4}>
                <Checkbox checked={r.useDefault} onChange={(event) => change(r.type, { useDefault: event.target.checked, thresholds: event.target.checked ? defaults : r.thresholds })}>
                  Seuils par défaut
                </Checkbox>
                <Select mode="multiple" aria-label={`Seuils pour ${r.label}`} style={{ minWidth: 300 }} options={dayOptions} disabled={r.useDefault}
                  value={r.useDefault ? defaults : r.thresholds} onChange={(value: number[]) => change(r.type, { thresholds: sortDays(value) })} />
              </Flex>
            ),
          },
          {
            title: 'Échu ou manquant : empêche de démarrer le service',
            render: (_, r) => <Switch checked={r.blocking} aria-label={`Blocage pour ${r.label}`} checkedChildren="Bloque" unCheckedChildren="Alerte seule" onChange={(blocking) => change(r.type, { blocking })} />,
          },
        ]}
      />
      {invalid && <Alert type="warning" showIcon style={{ marginTop: 16 }} title="Choisissez au moins un seuil, par défaut et pour chaque type réglé à part." />}
      <Flex gap="small" style={{ marginTop: 16 }}>
        <Button type="primary" onClick={() => void save()} loading={pending} disabled={invalid}>Enregistrer</Button>
      </Flex>
      <p className="muted">Les alertes déjà ouvertes sont mises à jour tout de suite. Les documents des véhicules gardent les seuils par défaut.</p>
    </Section>
  );
}
