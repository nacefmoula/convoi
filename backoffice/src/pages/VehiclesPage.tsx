import { Button } from 'antd';
import { Container, Truck } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, emptyToNull, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { SearchField, statusChips, useFilters } from '../components/filters';
import { Chips, DocumentTag, FormModal, ObjectCell, PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import VehicleFields, { VEHICLE_TEXT, type VehicleKind } from '../components/VehicleFields';
import { count, day, integer } from '../format';
import { VEHICLE_STATUS } from '../labels';
import type { Page, Vehicle } from '../types';

/** Liste des camions ou des remorques. */
export default function VehiclesPage({ kind }: { kind: VehicleKind }) {
  const text = VEHICLE_TEXT[kind];
  const navigate = useNavigate();
  const canEdit = useCan('PARC');
  const filters = useFilters(kind, { q: '', status: '' });
  const { values, set } = filters;
  const [creating, setCreating] = useState(false);
  const truck = kind === 'trucks';
  const fleet = useApi<Page<Vehicle>>(`/${kind}`, { params: { pageSize: 200 } });
  const ready = fleet.data?.items.filter((v) => v.status === 'AVAILABLE').length ?? 0;
  const { run, pending } = useAction();
  return (
    <>
      <PageHeader title={text.title} subtitle={fleet.data && `${count(fleet.data.total, truck ? 'camion' : 'remorque')}, dont ${ready} disponible${ready > 1 ? 's' : ''}.`}>
        {canEdit && <Button type="primary" onClick={() => setCreating(true)}>{text.create}</Button>}
      </PageHeader>
      <PagedTable<Vehicle>
        path={`/${kind}`}
        params={values}
        filters={filters}
        toolbar={(
          <>
            <SearchField value={values.q} onChange={(q) => set({ q })} placeholder="N° de parc, immatriculation" />
            <Chips value={values.status} options={statusChips(VEHICLE_STATUS, truck ? 'Tous' : 'Toutes')} onChange={(status) => set({ status })} />
          </>
        )}
        empty={truck ? 'Aucun camion. Ajoutez le premier pour pouvoir l\'affecter.' : 'Aucune remorque. Ajoutez la première pour pouvoir l\'affecter.'}
        emptyIcon={truck ? Truck : Container}
        emptyAction={canEdit && <Button onClick={() => setCreating(true)}>{text.create}</Button>}
        onRow={rowLink(({ id }) => void navigate(`${text.path}/${id}`))}
        columns={[
          { title: truck ? 'Camion' : 'Remorque', render: (_, v) => <ObjectCell icon={truck ? Truck : Container} title={v.code} detail={v.plate} /> },
          { title: truck ? 'Modèle' : 'Type', render: (_, v) => [v.kind, v.brand, v.model].filter(Boolean).join(' ') },
          ...(truck ? [{ title: 'Kilométrage', dataIndex: 'mileageKm', align: 'right' as const, render: (v: number) => `${integer(v)} km` }] : []),
          { title: 'Maintenance', render: (_, v) => [v.nextMaintenanceKm && `${integer(v.nextMaintenanceKm)} km`, v.nextMaintenanceAt && day(v.nextMaintenanceAt)].filter(Boolean).join(' - ') || '-' },
          { title: 'Documents', render: (_, v) => <DocumentTag status={v.documentStatus} /> },
          { title: 'Statut', dataIndex: 'status', render: (v: string) => <StatusTag labels={VEHICLE_STATUS} value={v} /> },
        ]}
      />
      <FormModal title={text.create} open={creating} onClose={() => setCreating(false)} pending={pending} width={640} okText="Créer"
        initialValues={{ status: 'AVAILABLE', ...(truck ? { mileageKm: 0 } : { usefulLengthM: 13.6 }) }}
        onSubmit={(values) => run(() => api.post(`/${kind}`, emptyToNull(values)), truck ? 'Camion créé' : 'Remorque créée')}>
        <VehicleFields kind={kind} />
      </FormModal>
    </>
  );
}
