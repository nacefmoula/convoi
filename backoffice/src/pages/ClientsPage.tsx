import { Button, Input, Switch, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, useAction, useApi } from '../api';
import { useCan } from '../auth';
import ClientFields, { clientBody } from '../components/ClientFields';
import { DataTable, FormModal, PageHeader, rowLink, StatusTag } from '../components/ui';
import type { Client } from '../types';

export default function ClientsPage() {
  const navigate = useNavigate();
  const canEdit = useCan('COMPTA');
  const [search, setSearch] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [creating, setCreating] = useState(false);
  const query = useApi<Client[]>('/clients', { params: { search, includeInactive: includeInactive || undefined } });
  const { run, pending } = useAction();

  const create = (values: Partial<Client>) =>
    run(async () => {
      const client = await api.post<Client>('/clients', clientBody(values));
      void navigate(`/clients/${client.id}`);
    }, 'Client créé');

  return (
    <>
      <PageHeader title="Clients et contrats">
        <span><Switch size="small" checked={includeInactive} onChange={setIncludeInactive} /> Inactifs</span>
        <Input.Search placeholder="Nom ou ville" allowClear onSearch={setSearch} style={{ width: 220 }} />
        {canEdit && <Button type="primary" onClick={() => setCreating(true)}>Nouveau client</Button>}
      </PageHeader>
      <DataTable<Client>
        query={query}
        items={query.data}
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        onRow={rowLink(({ id }) => void navigate(`/clients/${id}`))}
        columns={[
          { title: 'Nom', render: (_, c) => <><Typography.Text strong>{c.name}</Typography.Text> {!c.isActive && <StatusTag>Inactif</StatusTag>}</> },
          { title: 'Ville', render: (_, c) => `${c.postalCode} ${c.city}` },
          { title: 'Contact', dataIndex: 'contactName', render: (v: string | null) => v || '-' },
          { title: 'E-mail', dataIndex: 'email', render: (v: string | null) => v || '-' },
          { title: 'Téléphone', dataIndex: 'phone', render: (v: string | null) => v || '-' },
          { title: 'Paiement', dataIndex: 'paymentTermsDays', render: (v: number) => `${v} jours` },
        ]}
      />
      <FormModal<Partial<Client>> title="Nouveau client" open={creating} onClose={() => setCreating(false)} pending={pending} width={640} okText="Créer"
        initialValues={{ country: 'FR', paymentTermsDays: 30 }} onSubmit={create}>
        <ClientFields />
      </FormModal>
    </>
  );
}
