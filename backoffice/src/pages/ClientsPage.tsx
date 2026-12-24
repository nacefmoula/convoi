import { Button } from 'antd';
import { Building2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, useAction, useApi } from '../api';
import { useCan } from '../auth';
import ClientFields, { clientBody } from '../components/ClientFields';
import { SearchField, useFilters } from '../components/filters';
import { Chips, DataTable, FormModal, ObjectCell, PageHeader, rowLink, StatusTag } from '../components/ui';
import { count } from '../format';
import { useSendIds } from '../sending';
import type { Client } from '../types';

export default function ClientsPage() {
  const navigate = useNavigate();
  const canEdit = useCan('COMPTA');
  const filters = useFilters('clients', { search: '', inactive: false });
  const { values, set } = filters;
  const [creating, setCreating] = useState(false);
  const query = useApi<Client[]>('/clients', { params: { search: values.search, includeInactive: values.inactive || undefined } });
  const { run, pending } = useAction();

  const ids = useSendIds();
  const create = (values: Partial<Client>) =>
    run(async () => {
      const body = clientBody(values);
      const client = await api.post<Client>('/clients', { ...body, requestId: ids.of(body) });
      void navigate(`/clients/${client.id}`);
    }, 'Client créé');

  return (
    <>
      <PageHeader title="Clients et contrats" subtitle={query.data && `${count(query.data.length, 'client')}.`}>
        {canEdit && <Button type="primary" onClick={() => setCreating(true)}>Nouveau client</Button>}
      </PageHeader>
      <DataTable<Client>
        query={query}
        items={query.data}
        filters={filters}
        toolbar={(
          <>
            <SearchField value={values.search} onChange={(search) => set({ search })} placeholder="Nom ou ville" />
            <Chips value={values.inactive ? 'ALL' : 'ACTIVE'} options={[{ value: 'ACTIVE', label: 'Actifs' }, { value: 'ALL', label: 'Avec les inactifs' }]} onChange={(value) => set({ inactive: value === 'ALL' })} />
          </>
        )}
        empty="Aucun client. Ajoutez le premier pour créer des missions et des factures."
        emptyIcon={Building2}
        emptyAction={canEdit && <Button onClick={() => setCreating(true)}>Nouveau client</Button>}
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        onRow={rowLink(({ id }) => void navigate(`/clients/${id}`))}
        columns={[
          { title: 'Client', render: (_, c) => <ObjectCell icon={Building2} title={<>{c.name} {!c.isActive && <StatusTag>Inactif</StatusTag>}</>} detail={`${c.postalCode} ${c.city}`} /> },
          { title: 'Contact', render: (_, c) => <>{c.contactName || '-'}<div className="muted">{c.email}</div></> },
          { title: 'Téléphone', dataIndex: 'phone', render: (v: string | null) => v || '-' },
          { title: 'Délai de paiement', dataIndex: 'paymentTermsDays', align: 'right', render: (v: number) => `${v} jours` },
        ]}
      />
      <FormModal<Partial<Client>> title="Nouveau client" open={creating} onClose={() => setCreating(false)} pending={pending} width={640} okText="Créer"
        initialValues={{ country: 'FR', paymentTermsDays: 30 }} onSubmit={create}>
        <ClientFields />
      </FormModal>
    </>
  );
}
