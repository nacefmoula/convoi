import { Button, Form, Input, Select, Space, Switch } from 'antd';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, changed, toForm, useAction, useApi } from '../api';
import { day, toDay } from '../format';
import { options } from '../labels';
import type { DocumentItem } from '../types';
import { CopyLink } from './files';
import { DataTable, DayPicker, DocumentTag, FileInput, FormModal, required, RowActions, Section, useConfirm, StatusTag } from './ui';

/** Documents d'un conducteur ou d'un véhicule : échéances, copies, ajout et renouvellement. */
export default function DocumentsPanel({ path, addPath = path, itemPath, labels, canEdit, withIssueDate, required: requiredTypes, title }: {
  path: string;
  /** Route d'ajout, quand elle diffère de celle de lecture. */
  addPath?: string;
  itemPath: string;
  labels: Record<string, string>;
  canEdit: boolean;
  withIssueDate?: boolean;
  /** Types dont l'absence est signalée (par défaut tous, sauf « Autre »). */
  required?: string[];
  title?: string;
}) {
  const [archived, setArchived] = useState(false);
  const [editing, setEditing] = useState<DocumentItem | 'new' | null>(null);
  const [type, setType] = useState<string>();
  const query = useApi<DocumentItem[]>(path, { params: withIssueDate ? { archived: archived || undefined } : undefined });
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const current = editing && editing !== 'new' ? editing : undefined;
  const add = (wanted?: string) => {
    setType(wanted);
    setEditing('new');
  };

  // Seuls les types de ce panneau s'affichent : les documents du contrat se gèrent dans l'onglet LLD / LOA
  const documents = query.data?.filter((d) => d.type in labels);
  const present = new Set(documents?.filter((d) => !d.archivedAt).map((d) => d.type));
  const missing = documents ? (requiredTypes ?? Object.keys(labels).filter((key) => key !== 'AUTRE')).filter((key) => !present.has(key)) : [];

  return (
    <Section
      title={title}
      extra={
        <Space wrap>
          {withIssueDate && <Space><Switch size="small" checked={archived} onChange={setArchived} aria-labelledby="documents-archives" /><span id="documents-archives">Documents archivés</span></Space>}
          {canEdit && <Button type="primary" onClick={() => add()}>Ajouter un document</Button>}
        </Space>
      }
    >
      <DataTable<DocumentItem>
        query={query}
        items={documents}
        empty="Aucun document enregistré."
        columns={[
          { title: 'Document', dataIndex: 'type', render: (value: string) => labels[value] ?? value },
          { title: 'N°', dataIndex: 'number', render: (value: string | null) => value || '-' },
          ...(withIssueDate ? [{ title: 'Délivré le', dataIndex: 'issuedAt', render: (value: string | null) => day(value) }] : []),
          { title: 'Expire le', dataIndex: 'expiresAt', render: (value: string | null) => (value ? day(value) : 'À planifier') },
          { title: 'Statut', render: (_, d) => (d.archivedAt ? <StatusTag>Archivé</StatusTag> : <DocumentTag status={d.status} daysLeft={d.daysLeft} />) },
          { title: 'Copie', render: (_, d) => <CopyLink fileId={d.fileId} /> },
          ...(canEdit
            ? [{
                title: '',
                render: (_: unknown, d: DocumentItem) => (
                  <RowActions menu={[{
                    key: 'delete', label: 'Supprimer', icon: <Trash2 />, danger: true,
                    onClick: () => confirm(
                      'Supprimer ce document ?', 'La copie sera aussi effacée.',
                      () => run(() => api.delete(`${itemPath}/${d.id}`), 'Document supprimé'), true,
                    ),
                  }]}>
                    {!d.archivedAt && <Button size="small" onClick={() => setEditing(d)}>Modifier</Button>}
                    {!d.archivedAt && withIssueDate && d.type !== 'AUTRE' && <Button size="small" onClick={() => add(d.type)}>Renouveler</Button>}
                  </RowActions>
                ),
              }]
            : []),
        ]}
      />
      {missing.length > 0 && <p style={{ marginBottom: 0 }}>Manquants : {missing.map((key) => <StatusTag key={key}>{labels[key]}</StatusTag>)}</p>}
      <FormModal<{ type: string; number?: string; issuedAt?: string | null; expiresAt?: string | null; file?: File }>
        title={current ? `Modifier : ${labels[current.type]}` : 'Ajouter un document'}
        open={!!editing}
        onClose={() => setEditing(null)}
        pending={pending}
        initialValues={current
          ? { number: current.number, issuedAt: toDay(current.issuedAt), expiresAt: toDay(current.expiresAt) }
          : { type }}
        onSubmit={(values, opened) => run(
          () => (current ? api.patch(`${itemPath}/${current.id}`, toForm(changed(opened, values))) : api.post(addPath, toForm(values))),
          'Document enregistré',
        )}
      >
        {!current && (
          <Form.Item name="type" label="Type" rules={required}
            extra={withIssueDate ? 'Un document du même type est archivé et remplacé.' : undefined}>
            <Select options={options(labels)} />
          </Form.Item>
        )}
        <Form.Item name="number" label="Numéro"><Input maxLength={60} /></Form.Item>
        {withIssueDate && <Form.Item name="issuedAt" label="Délivré le"><DayPicker /></Form.Item>}
        <Form.Item name="expiresAt" label="Expire le" extra="Vide : sans échéance, ou à planifier"><DayPicker /></Form.Item>
        <Form.Item name="file" label={current?.fileId ? 'Remplacer la copie' : 'Copie (photo ou PDF, 10 Mo maximum)'}><FileInput /></Form.Item>
      </FormModal>
    </Section>
  );
}
