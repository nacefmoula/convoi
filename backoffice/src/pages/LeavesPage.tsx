import { Button, Form, InputNumber, Tabs } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, useAction, useApi } from '../api';
import { PersonCell } from '../components/DriverCells';
import { statusChips, useFilters } from '../components/filters';
import LeaveCalendar from '../components/LeaveCalendar';
import LeaveTable, { LeaveDrawer } from '../components/LeaveTable';
import { DriverSelect } from '../components/selects';
import { Chips, DataTable, FormModal, PageHeader, required, RowActions } from '../components/ui';
import { useCounts } from '../components/useCounts';
import { count, days, fullName } from '../format';
import { LEAVE_STATUS } from '../labels';
import type { Driver, Page } from '../types';

/** Congés (W9) : demandes à traiter, calendrier d'équipe et soldes. */
export default function LeavesPage() {
  const { leaves: waiting } = useCounts();
  const [search, setSearch] = useSearchParams();
  const tab = search.get('onglet') ?? 'demandes';
  const filters = useFilters<{ status: string; driverId?: string }>('conges', { status: 'PENDING' });
  const { status, driverId } = filters.values;
  return (
    <>
      <PageHeader title="Congés" subtitle={waiting === undefined ? undefined : waiting ? `${count(waiting, 'demande')} à traiter.` : 'Aucune demande à traiter. Tout est à jour.'} />
      <Tabs
        activeKey={tab}
        onChange={(onglet) => setSearch({ onglet }, { replace: true })}
        destroyOnHidden
        items={[
          {
            key: 'demandes',
            label: 'Demandes',
            children: (
              <LeaveTable
                params={{ status, driverId }}
                filters={filters}
                empty={status === 'PENDING' ? 'Aucune demande à traiter. Tout est à jour.' : 'Aucun congé ici.'}
                toolbar={(
                  <>
                    <Chips value={status} onChange={(value) => filters.set({ status: value })} options={statusChips(LEAVE_STATUS)} />
                    <DriverSelect value={driverId} onChange={(value: string) => filters.set({ driverId: value })} style={{ width: 200 }} />
                  </>
                )}
              />
            ),
          },
          { key: 'calendrier', label: 'Calendrier', children: <LeaveCalendar /> },
          { key: 'soldes', label: 'Soldes', children: <Balances /> },
        ]}
      />
      <LeaveDrawer />
    </>
  );
}

function Balances() {
  const query = useApi<Page<Driver>>('/drivers', { params: { status: 'ACTIVE', pageSize: 200 } });
  const [editing, setEditing] = useState<Driver | null>(null);
  const { run, pending } = useAction();
  return (
    <>
      <DataTable<Driver>
        query={query}
        items={query.data?.items}
        empty="Aucun conducteur actif."
        columns={[
          { title: 'Conducteur', render: (_, d) => <PersonCell person={d} detail={d.employeeNo} /> },
          { title: 'Solde de congés payés', align: 'right', render: (_, d) => days(Number(d.leaveBalance)) },
          { title: '', align: 'right', render: (_, d) => <RowActions><Button size="small" onClick={() => setEditing(d)}>Corriger</Button></RowActions> },
        ]}
      />
      <FormModal<{ balance: number }>
        title={`Solde de ${editing ? fullName(editing) : ''}`} open={!!editing} onClose={() => setEditing(null)} pending={pending} initialValues={{ balance: Number(editing?.leaveBalance ?? 0) }}
        onSubmit={(values) => run(() => api.put(`/drivers/${editing!.id}/leave-balance`, values), 'Solde enregistré')}
      >
        <Form.Item name="balance" label="Jours ouvrés disponibles" extra="Les congés déjà validés sont déduits. Les demandes en attente ne le sont pas encore." rules={required}>
          <InputNumber min={0} max={99} step={0.5} precision={1} decimalSeparator="," style={{ width: 160 }} />
        </Form.Item>
      </FormModal>
    </>
  );
}
