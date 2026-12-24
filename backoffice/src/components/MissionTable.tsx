import { Button, Descriptions, Form } from 'antd';
import { Ban, CircleCheck, Navigation, Pencil, UserRoundPen } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { api, useAction, useApi, type Params } from '../api';
import { useCan } from '../auth';
import { dateTime, driverName, euros, meters, period, tons } from '../format';
import { MISSION_STATUS } from '../labels';
import type { Mission } from '../types';
import AssignMissionModal from './AssignMissionModal';
import type { Filters } from './filters';
import MissionForm from './MissionForm';
import { LoadPanel, LoadTags } from './MissionLoad';
import { KM_SOURCE_LABEL } from './RouteKm';
import { RETURN_MODES, TransportModal } from './Transport';
import { FormModal, InstantPicker, Loaded, ObjectCell, PagedTable, required, RowActions, rowLink, SidePanel, StatusTag, useConfirm } from './ui';

const contact = (name: string | null, phone: string | null, label: string) =>
  name || phone ? <div key={label}>{label} : {[name, phone].filter(Boolean).join(', ')}</div> : null;

/** Étapes saisies par le conducteur, avec leur heure. */
const steps = (m: Mission): [string, string | null][] => [
  ['En route', m.enRouteAt], ['Arrivé au chargement', m.arrivedAt], ['Chargé', m.loadedAt], ['Livré', m.deliveredAt],
];

const goods = (m: Mission) => [m.goods, m.weightKg && tons(m.weightKg), m.loadingMeters != null && `${meters(m.loadingMeters)} de plancher`].filter(Boolean).join(', ') || '-';

/** Liste des missions ; la mission ouverte est dans l'adresse (?mission=...). */
export function MissionTable({ params, filters, toolbar, emptyAction }: { params?: Params; filters?: Filters<object>; toolbar?: ReactNode; emptyAction?: ReactNode }) {
  const [search, setSearch] = useSearchParams();
  const [editing, setEditing] = useState<Mission | null>(null);
  const [assigning, setAssigning] = useState<Mission | null>(null);
  const [delivering, setDelivering] = useState<Mission | null>(null);
  const { run, pending } = useAction();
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
        ...(waiting ? [{ key: 'edit', label: 'Modifier', icon: <Pencil />, onClick: () => setEditing(m) }] : [
          { key: 'delivered', label: 'Déclarer livrée…', icon: <CircleCheck />, onClick: () => setDelivering(m) },
          { key: 'relay', label: 'Confier à un autre conducteur…', icon: <UserRoundPen />, onClick: () => setAssigning(m) },
        ]),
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
          { title: 'Marchandise', render: (_, m) => <>{goods(m)}{(m.load?.group || m.load?.over) && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4, maxWidth: 230 }}><LoadTags mission={m} /></div>}</> },
          { title: 'Statut', dataIndex: 'status', render: (v: string) => <StatusTag labels={MISSION_STATUS} value={v} /> },
          { title: '', align: 'right', render: (_, m) => actions(m) },
        ]}
      />
      <SidePanel title="Mission" size={460} open={!!opened} onClose={() => open(null)}>
        {opened && <MissionDetail id={opened} actions={actions} onOpen={open} />}
      </SidePanel>
      {editing && <MissionForm mission={editing} onClose={() => setEditing(null)} />}
      <FormModal<{ deliveredAt: string }>
        title={`Déclarer ${delivering?.reference ?? 'la mission'} livrée`} open={!!delivering} onClose={() => setDelivering(null)} pending={pending} okText="Déclarer livrée"
        onSubmit={({ deliveredAt }) => run(() => api.post(`/missions/${delivering!.id}/delivered`, { deliveredAt }), 'Mission livrée')}
      >
        <Form.Item name="deliveredAt" label="Livrée le" rules={required} extra="Quand le conducteur n'a pas pu le dire dans l'application. Vérifiez ensuite les kilomètres dans « Transport ».">
          <InstantPicker />
        </Form.Item>
      </FormModal>
      <AssignMissionModal mission={assigning} onClose={() => setAssigning(null)} />
    </>
  );
}

/** « 390 km » ou « - » : une valeur du transport, avec son unité. */
const value = (n: number | null | undefined, unit: string) => (n == null ? '-' : `${n} ${unit}`);
const money = (cents: number | null | undefined) => (cents == null ? '-' : euros(cents / 100));

/** Transport prévu et réel (résultat de gestion) ; le réel est relevé au GPS à la livraison et se corrige ici. */
function Transport({ mission }: { mission: Mission }) {
  const [editing, setEditing] = useState(false);
  const can = useCan('EXPLOITATION', 'COMPTA');
  const rows: [string, string, string][] = [
    ['Kilomètres (aller)', `${value(mission.plannedKm, 'km')}${mission.plannedKm != null && mission.plannedKmSource ? ` (${KM_SOURCE_LABEL[mission.plannedKmSource]})` : ''}`, mission.actualKm == null && mission.gpsPartialKm != null ? 'à vérifier' : value(mission.actualKm, 'km')],
    ['Jours', value(mission.plannedDays, 'j'), value(mission.actualDays, 'j')],
    ...(mission.actualDriverDays == null ? [] : [['Jours du conducteur', '-', value(mission.actualDriverDays, 'j')] as [string, string, string]]),
    ['Péages et frais', money(mission.plannedTollsCents), money(mission.actualTollsCents)],
  ];
  return (
    <div>
      <table style={{ borderCollapse: 'collapse' }}>
        <thead><tr><th /><th style={{ textAlign: 'right', padding: '0 12px', fontWeight: 500 }}>Prévu</th><th style={{ textAlign: 'right', padding: '0 12px', fontWeight: 500 }}>Réel</th></tr></thead>
        <tbody>{rows.map(([label, planned, actual]) => <tr key={label}><td className="muted">{label}</td><td style={{ textAlign: 'right', padding: '0 12px' }}>{planned}</td><td style={{ textAlign: 'right', padding: '0 12px' }}>{actual}</td></tr>)}</tbody>
      </table>
      {mission.actualKm == null && mission.gpsPartialKm != null && <div style={{ marginTop: 4 }}><StatusTag tone="gold">GPS coupé en route : {mission.gpsPartialKm} km relevés, le prévu est compté</StatusTag></div>}
      <div style={{ marginTop: 4 }}><span className="muted">Retour :</span> {RETURN_MODES[mission.returnMode ?? 'VIDE'].label}{mission.returnMode === 'CHARGE' && mission.returnLoadedKm != null ? ` (${mission.returnLoadedKm} km au retour)` : ''}</div>
      <div className="muted" style={{ marginTop: 4 }}>{mission.actualsFrozenAt ? `Réel relevé à la livraison (${dateTime(mission.actualsFrozenAt)}).` : 'Le réel est relevé au GPS à la livraison.'} Le résultat de gestion prend le réel, sinon le prévu.</div>
      {can && <Button size="small" style={{ marginTop: 8 }} onClick={() => setEditing(true)}>Corriger le transport</Button>}
      {editing && <TransportModal mission={mission} onClose={() => setEditing(false)} />}
    </div>
  );
}

function MissionDetail({ id, actions, onOpen }: { id: string; actions: (mission: Mission) => ReactNode; onOpen: (id: string) => void }) {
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
              { label: 'Chargement', children: <LoadPanel mission={m} onOpen={onOpen} /> },
              { label: 'Consignes', children: m.instructions || '-' },
              { label: 'Transport', children: <Transport mission={m} /> },
            ]}
          />
          {actions(m)}
        </>
      )}
    </Loaded>
  );
}
