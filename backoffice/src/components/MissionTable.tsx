import { Button, Descriptions, Drawer } from 'antd';
import { Ban, Navigation, Pencil } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { api, useAction, useApi, type Params } from '../api';
import { dateTime, driverName, period, tons } from '../format';
import { MISSION_STATUS } from '../labels';
import type { Mission } from '../types';
import AssignMissionModal from './AssignMissionModal';
import type { Filters } from './filters';
import MissionForm from './MissionForm';
import { Loaded, ObjectCell, PagedTable, RowActions, rowLink, StatusTag, useConfirm } from './ui';

const contact = (name: string | null, phone: string | null, label: string) =>
  name || phone ? <div key={label}>{label} : {[name, phone].filter(Boolean).join(', ')}</div> : null;

/** Étapes saisies par le conducteur, avec leur heure. */
const steps = (m: Mission): [string, string | null][] => [
  ['En route', m.enRouteAt], ['Arrivé au chargement', m.arrivedAt], ['Chargé', m.loadedAt], ['Livré', m.deliveredAt],
];

const goods = (m: Mission) => [m.goods, m.weightKg && tons(m.weightKg)].filter(Boolean).join(', ') || '-';

/** Liste des missions ; la mission ouverte est dans l'adresse (?mission=...). */
export function MissionTable({ params, filters, toolbar, emptyAction }: { params?: Params; filters?: Filters<object>; toolbar?: ReactNode; emptyAction?: ReactNode }) {
  const [search, setSearch] = useSearchParams();
  const [editing, setEditing] = useState<Mission | null>(null);
  const [assigning, setAssigning] = useState<Mission | null>(null);
  const { run } = useAction();
  const confirm = useConfirm();
  const opened = search.get('mission');
  const open = (id: string | null) => setSearch((previous) => {
    const next = new URLSearchParams(previous);
    if (id) next.set('mission', id);
    else next.delete('mission');
    return next;
  }, { replace: true });

  const actions = (m: Mission) => {
    const waiting = m.status === 'DRAFT' || m.status === 'PLANNED';
    if (!waiting && m.status !== 'IN_PROGRESS') return null;
    const cancel = () => confirm(
      `Annuler la mission ${m.reference} ?`, 'Elle restera visible dans la liste, avec le statut « Annulée ».',
      () => run(() => api.patch(`/missions/${m.id}`, { status: 'CANCELLED' }), 'Mission annulée'), true,
    );
    return (
      <RowActions menu={[
        ...(waiting ? [{ key: 'edit', label: 'Modifier', icon: <Pencil />, onClick: () => setEditing(m) }] : []),
        { key: 'cancel', label: 'Annuler la mission', icon: <Ban />, danger: true, onClick: cancel },
      ]}>
        {waiting
          ? <Button size="small" onClick={() => setAssigning(m)}>{m.driverId ? 'Réaffecter' : 'Affecter'}</Button>
          : <Button size="small" onClick={() => setEditing(m)}>Modifier</Button>}
      </RowActions>
    );
  };

  return (
    <>
      <PagedTable<Mission>
        path="/missions"
        params={params}
        every={30}
        filters={filters}
        toolbar={toolbar}
        empty="Aucune mission. Créez la première : le conducteur la verra aussitôt dans son application."
        emptyIcon={Navigation}
        emptyAction={emptyAction}
        onRow={rowLink(({ id }) => open(id))}
        columns={[
          { title: 'Trajet', render: (_, m) => <ObjectCell icon={Navigation} title={`${m.pickupCity} → ${m.deliveryCity}`} detail={period(m.pickupAt, m.deliveryAt)} /> },
          { title: 'Client', render: (_, m) => <><strong>{m.client.name}</strong><div className="muted">{m.reference}</div></> },
          { title: 'Conducteur', render: (_, m) => driverName(m.driver) },
          { title: 'Marchandise', render: (_, m) => goods(m) },
          { title: 'Statut', dataIndex: 'status', render: (v: string) => <StatusTag labels={MISSION_STATUS} value={v} /> },
          { title: '', align: 'right', render: (_, m) => actions(m) },
        ]}
      />
      <Drawer title="Mission" size={460} open={!!opened} onClose={() => open(null)}>
        {opened && <MissionDetail id={opened} actions={actions} />}
      </Drawer>
      {editing && <MissionForm mission={editing} onClose={() => setEditing(null)} />}
      <AssignMissionModal mission={assigning} onClose={() => setAssigning(null)} />
    </>
  );
}

function MissionDetail({ id, actions }: { id: string; actions: (mission: Mission) => ReactNode }) {
  const query = useApi<Mission>(`/missions/${id}`);
  return (
    <Loaded query={query}>
      {(m) => (
        <>
          <h2 style={{ margin: '0 0 8px', fontSize: 20, fontWeight: 600 }}>{m.pickupCity} → {m.deliveryCity}</h2>
          <StatusTag labels={MISSION_STATUS} value={m.status} /> <span className="muted">{m.reference}</span>
          <Descriptions column={1} layout="vertical" size="small" colon={false} style={{ margin: '16px 0' }}
            items={[
              { label: 'Client', children: <strong>{m.client.name}</strong> },
              { label: 'Enlèvement', children: <>{m.pickupAddress}, {m.pickupCity}<br />{dateTime(m.pickupAt)}</> },
              { label: 'Livraison', children: <>{m.deliveryAddress}, {m.deliveryCity}<br />{dateTime(m.deliveryAt)}</> },
              { label: 'Contacts', children: <>{contact(m.pickupContactName, m.pickupContactPhone, 'Chargement')}{contact(m.deliveryContactName, m.deliveryContactPhone, 'Livraison')}</> },
              { label: 'Conducteur', children: driverName(m.driver) },
              { label: 'Avancement', children: <>{steps(m).map(([label, at]) => <div key={label}>{label} : {at ? dateTime(at) : '-'}</div>)}</> },
              { label: 'Marchandise', children: goods(m) },
              { label: 'Consignes', children: m.instructions || '-' },
            ]}
          />
          {actions(m)}
        </>
      )}
    </Loaded>
  );
}
