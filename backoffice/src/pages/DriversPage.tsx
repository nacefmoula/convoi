import { App, Button, Typography } from 'antd';
import { Users } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, emptyToNull, useAction, useApi } from '../api';
import ActivationCode from '../components/ActivationCode';
import DriverFields from '../components/DriverFields';
import { DriverDocumentsTag, PersonCell } from '../components/DriverCells';
import { SearchField, statusChips, useFilters } from '../components/filters';
import { Chips, FormModal, PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import { count } from '../format';
import { DRIVER_STATUS } from '../labels';
import type { Activation, Driver, ExpiringDocument } from '../types';

export default function DriversPage() {
  const navigate = useNavigate();
  const { modal } = App.useApp();
  const filters = useFilters('conducteurs', { q: '', status: '' });
  const { values, set } = filters;
  const [creating, setCreating] = useState(false);
  const { data: due } = useApi<ExpiringDocument[]>('/driver-documents/expiring', { every: 60 });
  const late = due && new Set(due.map((d) => d.driver.id)).size;
  const { run, pending } = useAction();

  const create = (values: object) =>
    run(async () => {
      const { driver, ...activation } = await api.post<Activation & { driver: Driver }>('/drivers', emptyToNull(values));
      modal.success({
        title: `${driver.firstName} ${driver.lastName} est enregistré`,
        width: 480,
        content: <ActivationCode {...activation} />,
        okText: 'Ouvrir la fiche',
        onOk: () => void navigate(`/conducteurs/${driver.id}`),
      });
    });

  return (
    <>
      <PageHeader title="Conducteurs" subtitle={late === undefined ? undefined : late ? `${count(late, 'conducteur')} avec un document expiré ou à renouveler.` : 'Tous les documents sont à jour.'}>
        <Button type="primary" onClick={() => setCreating(true)}>Nouveau conducteur</Button>
      </PageHeader>
      <PagedTable<Driver>
        path="/drivers"
        params={values}
        filters={filters}
        toolbar={(
          <>
            <SearchField value={values.q} onChange={(q) => set({ q })} placeholder="Nom, e-mail, matricule" />
            <Chips value={values.status} options={statusChips(DRIVER_STATUS)} onChange={(status) => set({ status })} />
          </>
        )}
        empty="Aucun conducteur. Créez le premier : il recevra un code d'activation pour l'application."
        emptyIcon={Users}
        emptyAction={<Button onClick={() => setCreating(true)}>Nouveau conducteur</Button>}
        onRow={rowLink(({ id }) => void navigate(`/conducteurs/${id}`))}
        columns={[
          { title: 'Conducteur', render: (_, d) => <PersonCell person={d} detail={d.email} /> },
          { title: 'Matricule', dataIndex: 'employeeNo', render: (v: string | null) => v || '-' },
          { title: 'Téléphone', dataIndex: 'phone', render: (v: string | null) => v || '-' },
          { title: 'Documents', render: (_, d) => <DriverDocumentsTag driver={d} /> },
          { title: 'Statut', dataIndex: 'status', render: (v: string) => <StatusTag labels={DRIVER_STATUS} value={v} /> },
        ]}
      />
      <FormModal title="Nouveau conducteur" open={creating} onClose={() => setCreating(false)} pending={pending} onSubmit={create} okText="Créer" width={640}>
        <DriverFields />
        <Typography.Text type="secondary">Un code d'activation sera affiché après la création.</Typography.Text>
      </FormModal>
    </>
  );
}
