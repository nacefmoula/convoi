import { Button, Input, Select, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, emptyToNull, useAction } from '../api';
import { useCan } from '../auth';
import { DocumentTag, FormModal, PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import VehicleFields, { VEHICLE_TEXT, type VehicleKind } from '../components/VehicleFields';
import { day, integer } from '../format';
import { options, VEHICLE_STATUS } from '../labels';
import type { Vehicle } from '../types';

/** Liste des camions ou des remorques. */
export default function VehiclesPage({ kind }: { kind: VehicleKind }) {
  const text = VEHICLE_TEXT[kind];
  const navigate = useNavigate();
  const canEdit = useCan('PARC');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>();
  const [creating, setCreating] = useState(false);
  const { run, pending } = useAction();
  return (
    <>
      <PageHeader title={text.title}>
        <Input.Search placeholder="N° de parc, immatriculation" allowClear onSearch={setQ} style={{ width: 240 }} />
        <Select allowClear placeholder="Statut" options={options(VEHICLE_STATUS)} value={status} onChange={setStatus} style={{ width: 150 }} />
        {canEdit && <Button type="primary" onClick={() => setCreating(true)}>{text.create}</Button>}
      </PageHeader>
      <PagedTable<Vehicle>
        path={`/${kind}`}
        params={{ q, status }}
        onRow={rowLink(({ id }) => void navigate(`${text.path}/${id}`))}
        columns={[
          { title: 'N° de parc', dataIndex: 'code', render: (v: string) => <Typography.Text strong>{v}</Typography.Text> },
          { title: 'Immatriculation', dataIndex: 'plate' },
          { title: kind === 'trucks' ? 'Marque / modèle' : 'Type / marque', render: (_, v) => [v.kind, v.brand, v.model].filter(Boolean).join(' ') },
          ...(kind === 'trucks' ? [{ title: 'Kilométrage', dataIndex: 'mileageKm', align: 'right' as const, render: (v: number) => `${integer(v)} km` }] : []),
          { title: 'Maintenance', render: (_, v) => [v.nextMaintenanceKm && `${integer(v.nextMaintenanceKm)} km`, v.nextMaintenanceAt && day(v.nextMaintenanceAt)].filter(Boolean).join(' - ') || '-' },
          { title: 'Documents', render: (_, v) => <DocumentTag status={v.documentStatus} /> },
          { title: 'Statut', dataIndex: 'status', render: (v: string) => <StatusTag labels={VEHICLE_STATUS} value={v} /> },
        ]}
      />
      <FormModal title={text.create} open={creating} onClose={() => setCreating(false)} pending={pending} width={640} okText="Créer"
        initialValues={{ status: 'AVAILABLE', ...(kind === 'trucks' ? { mileageKm: 0 } : {}) }}
        onSubmit={(values) => run(() => api.post(`/${kind}`, emptyToNull(values)), 'Enregistré')}>
        <VehicleFields kind={kind} />
      </FormModal>
    </>
  );
}
