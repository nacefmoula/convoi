import { Button, DatePicker, Descriptions, Flex, Select } from 'antd';
import dayjs from 'dayjs';
import { Download, History } from 'lucide-react';
import { useState } from 'react';
import { useApi, withParams } from '../api';
import { auditField, auditValue } from '../audit';
import { useDownload } from '../components/files';
import { SearchField, useFilters } from '../components/filters';
import { ObjectCell, PagedTable, PageHeader, rowLink, ScrollTable, SidePanel, StatusTag } from '../components/ui';
import { fullName } from '../format';
import { AUDIT_ACTION, AUDIT_ENTITY, auditWords } from '../labels';
import type { AuditEntry, AuditFilterValues } from '../types';

interface Values {
  from?: string;
  to?: string;
  userId?: string;
  entity?: string;
  action?: string;
  entityId?: string;
}

const DAY = 'YYYY-MM-DD';
const entityName = (entity: string) => AUDIT_ENTITY[entity] ?? entity;
const shortId = (id: string | null) => (id ? id.slice(0, 8) : '');

/** Journal d'audit (W28) : qui a fait quoi et quand. Lecture seule, SUPER_ADMIN seulement ; aucune position GPS. */
export default function AuditPage() {
  const filters = useFilters<Values>('journal-audit', {});
  const { from, to, userId, entity, action, entityId } = filters.values;
  const options = useApi<AuditFilterValues>('/audit-logs/filters');
  const [opened, setOpened] = useState<AuditEntry | null>(null);
  const { download, pending: exporting } = useDownload();
  const params = { from, to, userId, entity, action, entityId };

  return (
    <>
      <PageHeader title="Journal d'audit" subtitle="Chaque création, modification, suppression, connexion et export, avec son auteur. Les positions GPS n'y figurent jamais.">
        <Button icon={<Download />} loading={exporting} onClick={() => void download(withParams('/audit-logs/export', params), `journal-audit-${dayjs().format(DAY)}.csv`)}>Exporter en CSV</Button>
      </PageHeader>
      <PagedTable<AuditEntry>
        path="/audit-logs"
        params={params}
        filters={filters}
        emptyIcon={History}
        empty="Aucune ligne dans le journal."
        onRow={rowLink((entry) => setOpened(entry))}
        toolbar={(
          <>
            <DatePicker.RangePicker
              aria-label="Période"
              format="DD/MM/YYYY"
              allowEmpty={[true, true]}
              placeholder={['Du', 'Au']}
              value={[from ? dayjs(from) : null, to ? dayjs(to) : null]}
              presets={[
                { label: "Aujourd'hui", value: [dayjs(), dayjs()] },
                { label: '7 derniers jours', value: [dayjs().subtract(6, 'day'), dayjs()] },
                { label: '30 derniers jours', value: [dayjs().subtract(29, 'day'), dayjs()] },
              ]}
              onChange={(range) => filters.set({ from: range?.[0]?.format(DAY), to: range?.[1]?.format(DAY) })}
            />
            <Select<string> allowClear showSearch={{ optionFilterProp: 'label' }} aria-label="Utilisateur" placeholder="Utilisateur" style={{ width: 200 }} value={userId} onChange={(value) => filters.set({ userId: value })}
              loading={options.isPending} options={options.data?.users.map((u) => ({ value: u.id, label: fullName(u) }))} />
            <Select<string> allowClear showSearch={{ optionFilterProp: 'label' }} aria-label="Type d'objet" placeholder="Type d'objet" style={{ width: 200 }} value={entity} onChange={(value) => filters.set({ entity: value })}
              loading={options.isPending} options={options.data?.entities.map((e) => ({ value: e, label: entityName(e) }))} />
            <Select<string> allowClear aria-label="Opération" placeholder="Opération" style={{ width: 160 }} value={action} onChange={(value) => filters.set({ action: value })}
              loading={options.isPending} options={options.data?.actions.map((a) => ({ value: a, label: AUDIT_ACTION[a]?.text ?? a }))} />
            <SearchField value={entityId} onChange={(value) => filters.set({ entityId: value || undefined })} placeholder="Identifiant de l'objet" />
          </>
        )}
        columns={[
          { title: 'Date et heure', render: (_, e) => <span className="tabular">{dayjs(e.createdAt).format('DD/MM/YYYY HH:mm:ss')}</span> },
          { title: 'Utilisateur', render: (_, e) => <ObjectCell title={e.user ? fullName(e.user) : 'Système'} detail={e.user?.email} /> },
          { title: 'Opération', render: (_, e) => <StatusTag labels={AUDIT_ACTION} value={e.action} /> },
          { title: 'Objet', render: (_, e) => <ObjectCell title={entityName(e.entity)} detail={shortId(e.entityId)} /> },
          { title: 'Adresse IP', render: (_, e) => e.ip ?? '-' },
        ]}
      />
      <SidePanel title="Détail de la ligne" size={560} open={!!opened} onClose={() => setOpened(null)} destroyOnHidden>
        {opened && <Detail entry={opened} />}
      </SidePanel>
    </>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function Detail({ entry }: { entry: AuditEntry }) {
  const before = isObject(entry.before) ? entry.before : null;
  const after = isObject(entry.after) ? entry.after : null;
  // Champs qui changent (modification) ou toutes les valeurs (création, suppression)
  const words = auditWords(entry.entity);
  const fields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .filter((key) => !before || !after || !same(before[key], after[key]))
    .map((key) => ({ key, before: auditValue(key, before?.[key], words), after: auditValue(key, after?.[key], words) }))
    .filter((field) => field.before || field.after);
  return (
    <Flex vertical gap="middle">
      <Descriptions column={1} size="small" items={[
        { label: 'Date et heure', children: dayjs(entry.createdAt).format('DD/MM/YYYY HH:mm:ss') },
        { label: 'Utilisateur', children: entry.user ? `${fullName(entry.user)} (${entry.user.email})` : 'Système' },
        { label: 'Opération', children: <StatusTag labels={AUDIT_ACTION} value={entry.action} /> },
        { label: 'Objet', children: entityName(entry.entity) },
        { label: 'Identifiant', children: entry.entityId ? <span className="tabular">{entry.entityId}</span> : '-' },
        { label: 'Adresse IP', children: entry.ip ?? '-' },
      ]} />
      {fields.length > 0
        ? (
          <ScrollTable size="small" pagination={false} rowKey="key" dataSource={fields} scroll={{}} columns={[
            { title: 'Champ', dataIndex: 'key', render: auditField },
            { title: 'Avant', dataIndex: 'before', render: (value: string) => <span className="audit-value">{value || '-'}</span> },
            { title: 'Après', dataIndex: 'after', render: (value: string) => <span className="audit-value">{value || '-'}</span> },
          ]} />
        )
        : <span className="muted">Aucun détail enregistré pour cette ligne.</span>}
      {/* Quelques lignes ne portent qu'une liste ou une valeur, sans nom de champ */}
      {!!entry.before && !before && <p className="audit-value">Avant : {auditValue('', entry.before, words)}</p>}
      {!!entry.after && !after && <p className="audit-value">Après : {auditValue('', entry.after, words)}</p>}
    </Flex>
  );
}
