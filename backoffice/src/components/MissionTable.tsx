import { EditOutlined, EllipsisOutlined, StopOutlined } from '@ant-design/icons';
import { Button, Dropdown, Form, Space, Typography } from 'antd';
import { useState } from 'react';
import { api, useAction, type Params } from '../api';
import { driverName, period, tons } from '../format';
import { MISSION_STATUS } from '../labels';
import type { Mission } from '../types';
import MissionForm from './MissionForm';
import { DriverSelect } from './selects';
import { FormModal, PagedTable, StatusTag, useConfirm } from './ui';

export function MissionTable({ params }: { params?: Params }) {
  const [editing, setEditing] = useState<Mission | null>(null);
  const [assigning, setAssigning] = useState<Mission | null>(null);
  const { run, pending } = useAction();
  const confirm = useConfirm();

  return (
    <>
      <PagedTable<Mission>
        path="/missions"
        params={params}
        every={30}
        empty="Aucune mission"
        columns={[
          { title: 'Référence', dataIndex: 'reference' },
          { title: 'Client', render: (_, m) => <Typography.Text strong>{m.client.name}</Typography.Text> },
          { title: 'Trajet', render: (_, m) => <>{m.pickupCity} → {m.deliveryCity}<div className="muted">{period(m.pickupAt, m.deliveryAt)}</div></> },
          { title: 'Marchandise', render: (_, m) => [m.goods, m.weightKg && tons(m.weightKg)].filter(Boolean).join(' - ') || '-' },
          { title: 'Conducteur', render: (_, m) => driverName(m.driver) },
          { title: 'Statut', dataIndex: 'status', render: (v: string) => <StatusTag labels={MISSION_STATUS} value={v} /> },
          {
            title: '',
            align: 'right',
            render: (_, m) => {
              const open = m.status === 'DRAFT' || m.status === 'PLANNED';
              if (!open && m.status !== 'IN_PROGRESS') return null;
              const cancel = () => confirm(
                `Annuler la mission ${m.reference} ?`, 'Elle restera visible dans la liste, avec le statut « Annulée ».',
                () => run(() => api.patch(`/missions/${m.id}`, { status: 'CANCELLED' }), 'Mission annulée'), true,
              );
              return (
                <Space>
                  {open
                    ? <Button size="small" type={m.driverId ? 'default' : 'primary'} onClick={() => setAssigning(m)}>{m.driverId ? 'Réaffecter' : 'Affecter'}</Button>
                    : <Button size="small" onClick={() => setEditing(m)}>Modifier</Button>}
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [
                        ...(open ? [{ key: 'edit', label: 'Modifier', icon: <EditOutlined />, onClick: () => setEditing(m) }] : []),
                        { key: 'cancel', label: 'Annuler la mission', icon: <StopOutlined />, danger: true, onClick: cancel },
                      ],
                    }}
                  >
                    <Button size="small" type="text" icon={<EllipsisOutlined />} aria-label="Autres actions" />
                  </Dropdown>
                </Space>
              );
            },
          },
        ]}
      />
      {editing && <MissionForm mission={editing} onClose={() => setEditing(null)} />}
      <FormModal<{ driverId?: string }>
        title={`Conducteur de la mission ${assigning?.reference ?? ''}`}
        open={!!assigning}
        onClose={() => setAssigning(null)}
        pending={pending}
        initialValues={{ driverId: assigning?.driverId ?? undefined }}
        onSubmit={({ driverId }) => run(() => api.post(`/missions/${assigning!.id}/assign`, { driverId: driverId ?? null }), 'Mission mise à jour')}
      >
        <Form.Item name="driverId" label="Conducteur" extra="Vide : la mission revient « à affecter »."><DriverSelect /></Form.Item>
      </FormModal>
    </>
  );
}
