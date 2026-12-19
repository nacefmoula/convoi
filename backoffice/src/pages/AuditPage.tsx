import { App, Button, DatePicker, Descriptions, Drawer, Flex, Select, Table } from 'antd';
import dayjs from 'dayjs';
import { Download, History } from 'lucide-react';
import { useState } from 'react';
import { api, useApi, withParams } from '../api';
import { SearchField, useFilters } from '../components/filters';
import { ObjectCell, PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import { fullName } from '../format';
import { AUDIT_ACTION, AUDIT_ENTITY } from '../labels';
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
  const [exporting, setExporting] = useState(false);
  const { message } = App.useApp();
  const params = { from, to, userId, entity, action, entityId };

  /** Télécharge le CSV des lignes qui correspondent aux filtres affichés. */
  const download = async () => {
    setExporting(true);
    try {
      const url = URL.createObjectURL(await api.blob(withParams('/audit-logs/export', params)));
      const link = Object.assign(document.createElement('a'), { href: url, download: `journal-audit-${dayjs().format(DAY)}.csv` });
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      void message.error((error as Error).message, 8);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader title="Journal d'audit" subtitle="Chaque création, modification, suppression, connexion et export, avec son auteur. Les positions GPS n'y figurent jamais.">
        <Button icon={<Download />} loading={exporting} onClick={() => void download()}>Exporter en CSV</Button>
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
            <Select<string> allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Utilisateur" style={{ width: 200 }} value={userId} onChange={(value) => filters.set({ userId: value })}
              loading={options.isPending} options={options.data?.users.map((u) => ({ value: u.id, label: fullName(u) }))} />
            <Select<string> allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Type d'objet" style={{ width: 200 }} value={entity} onChange={(value) => filters.set({ entity: value })}
              loading={options.isPending} options={options.data?.entities.map((e) => ({ value: e, label: entityName(e) }))} />
            <Select<string> allowClear placeholder="Opération" style={{ width: 160 }} value={action} onChange={(value) => filters.set({ action: value })}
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
      <Drawer title="Détail de la ligne" size={560} open={!!opened} onClose={() => setOpened(null)} destroyOnHidden>
        {opened && <Detail entry={opened} />}
      </Drawer>
    </>
  );
}

const show = (value: unknown) => (typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value));
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function Detail({ entry }: { entry: AuditEntry }) {
  const before = isObject(entry.before) ? entry.before : null;
  const after = isObject(entry.after) ? entry.after : null;
  // Champs qui changent (modification) ou toutes les valeurs (création, suppression)
  const fields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .filter((key) => !before || !after || show(before[key]) !== show(after[key]))
    .map((key) => ({ key, before: show(before?.[key]), after: show(after?.[key]) }));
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
          <Table size="small" pagination={false} rowKey="key" dataSource={fields} scroll={{ x: 'max-content' }} columns={[
            { title: 'Champ', dataIndex: 'key' },
            { title: 'Avant', dataIndex: 'before', render: (value: string) => value || '-' },
            { title: 'Après', dataIndex: 'after', render: (value: string) => value || '-' },
          ]} />
        )
        : <span className="muted">Aucun détail enregistré pour cette ligne.</span>}
      {(!!entry.before && !before) || (!!entry.after && !after) ? <pre>{JSON.stringify({ before: entry.before, after: entry.after }, null, 2)}</pre> : null}
    </Flex>
  );
}
