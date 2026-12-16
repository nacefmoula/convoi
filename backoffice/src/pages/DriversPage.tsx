import { App, Button, Input, Select, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, emptyToNull, useAction } from '../api';
import ActivationCode from '../components/ActivationCode';
import DriverFields from '../components/DriverFields';
import { DocumentTag, FormModal, PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import { fullName } from '../format';
import { DRIVER_STATUS, options } from '../labels';
import type { Activation, Driver } from '../types';

export default function DriversPage() {
  const navigate = useNavigate();
  const { modal } = App.useApp();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>();
  const [creating, setCreating] = useState(false);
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
      <PageHeader title="Conducteurs">
        <Input.Search placeholder="Nom, e-mail, matricule" allowClear onSearch={setQ} style={{ width: 240 }} />
        <Select allowClear placeholder="Statut" options={options(DRIVER_STATUS)} value={status} onChange={setStatus} style={{ width: 130 }} />
        <Button type="primary" onClick={() => setCreating(true)}>Nouveau conducteur</Button>
      </PageHeader>
      <PagedTable<Driver>
        path="/drivers"
        params={{ q, status }}
        onRow={rowLink(({ id }) => void navigate(`/conducteurs/${id}`))}
        columns={[
          { title: 'Nom', render: (_, d) => <Typography.Text strong>{fullName(d)}</Typography.Text> },
          { title: 'Matricule', dataIndex: 'employeeNo', render: (v: string | null) => v || '-' },
          { title: 'Téléphone', dataIndex: 'phone', render: (v: string | null) => v || '-' },
          { title: 'E-mail', dataIndex: 'email' },
          { title: 'Documents', render: (_, d) => <DocumentTag status={d.documentStatus} /> },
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
