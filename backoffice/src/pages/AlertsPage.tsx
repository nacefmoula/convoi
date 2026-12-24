import { Button, Descriptions, Flex, Select } from 'antd';
import { Map } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { alertLook, alertTarget, canManage, splitAlert } from '../alerts';
import { api, useAction, useApi } from '../api';
import { useUser } from '../auth';
import CloseAlertModal from '../components/CloseAlertModal';
import { FileView } from '../components/files';
import { useFilters } from '../components/filters';
import { DriverSelect } from '../components/selects';
import { Chips, IconBadge, Loaded, ObjectCell, PagedTable, PageHeader, RowActions, rowLink, SidePanel, StatusTag } from '../components/ui';
import { useCounts } from '../components/useCounts';
import { count, dateTime, driverName, fullName } from '../format';
import { ALERT_STATUS, ALERT_TYPE, options } from '../labels';
import type { Alert } from '../types';

type State = 'OPENED' | 'OPEN' | 'CLOSED';
/** Sans statut, l'API renvoie toutes les alertes non closes. */
const STATUS: Record<State, string | undefined> = { OPENED: undefined, OPEN: 'OPEN', CLOSED: 'CLOSED' };

/** Alertes urgentes (W20) : SOS en tête, GPS coupés, puis les autres alertes sur demande. */
export default function AlertsPage() {
  const { role } = useUser();
  const navigate = useNavigate();
  const filters = useFilters<{ state: State; type?: string; driverId?: string }>('alertes-urgentes', { state: 'OPENED' });
  const { state, type, driverId } = filters.values;
  const { urgent: waiting } = useCounts();
  const [search, setSearch] = useSearchParams(); // alerte ouverte : ?alerte=...
  const open = (alerte: string | null) => setSearch(alerte ? { alerte } : {}, { replace: true });
  const [closing, setClosing] = useState<Alert | null>(null);
  const { run, pending } = useAction();
  const take = ({ id }: Alert) => void run(() => api.post(`/alerts/${id}/take`), 'Alerte prise en charge');

  return (
    <>
      <PageHeader title="Alertes urgentes" subtitle={waiting === undefined ? undefined
        : waiting ? `${count(waiting, 'alerte')} à prendre en charge.` : 'Aucune alerte à prendre en charge. Tout est à jour.'} />
      <PagedTable<Alert>
        path="/alerts"
        params={{ status: STATUS[state], driverId, ...(type === 'ALL' ? {} : type ? { type } : { urgent: true }) }}
        every={10}
        filters={filters}
        toolbar={(
          <>
            <Chips<State> value={state} onChange={(value) => filters.set({ state: value })}
              options={[{ value: 'OPENED', label: 'En cours' }, { value: 'OPEN', label: 'À prendre en charge' }, { value: 'CLOSED', label: 'Clôturées' }]} />
            <Select allowClear aria-label="Type d'alerte" placeholder="SOS et GPS coupés" value={type} onChange={(value: string) => filters.set({ type: value })} style={{ width: 210 }}
              options={[{ value: 'ALL', label: 'Tous les types' }, ...options(ALERT_TYPE)]} />
            <DriverSelect value={driverId} onChange={(value: string) => filters.set({ driverId: value })} style={{ width: 200 }} />
          </>
        )}
        empty={state === 'CLOSED' ? 'Aucune alerte clôturée.' : 'Aucune alerte en cours. Tout est à jour.'}
        onRow={rowLink(({ id }) => open(id))}
        columns={[
          {
            title: 'Alerte',
            render: (_, a) => {
              const { icon, tone } = alertLook(a);
              return <ObjectCell avatar={<IconBadge tone={tone} small>{icon}</IconBadge>} title={splitAlert(a).subject} detail={a.description ?? (a.type === 'SOS' ? 'Position reçue' : ALERT_TYPE[a.type])} />;
            },
          },
          { title: 'Conducteur', render: (_, a) => driverName(a.driver) },
          { title: 'Reçue le', render: (_, a) => dateTime(a.createdAt) },
          { title: 'Statut', render: (_, a) => <StatusTag labels={ALERT_STATUS} value={a.status} /> },
          { title: 'Suivie par', render: (_, a) => (a.handledBy ? <>{fullName(a.handledBy)}{a.closedAt && <div className="muted">{dateTime(a.closedAt)}</div>}</> : a.closedAt ? <>Automatique<div className="muted">{dateTime(a.closedAt)}</div></> : '-') },
          {
            title: '',
            align: 'right',
            render: (_, a) => {
              const path = alertTarget(a, role);
              return (
                <RowActions menu={path && a.status !== 'CLOSED' ? [{ key: 'open', label: a.type === 'SOS' || a.type === 'GPS_LOST' ? 'Voir sur la carte' : 'Ouvrir la fiche', onClick: () => void navigate(path) }] : undefined}>
                  {canManage(a, role) && a.status === 'OPEN' && <Button size="small" danger={a.type === 'SOS'} type={a.type === 'SOS' ? 'primary' : 'default'} disabled={pending} onClick={() => take(a)}>Prendre en charge</Button>}
                  {canManage(a, role) && a.status === 'IN_PROGRESS' && <Button size="small" onClick={() => setClosing(a)}>Clôturer</Button>}
                </RowActions>
              );
            },
          },
        ]}
      />
      <SidePanel title="Alerte" size={480} open={!!search.get('alerte')} onClose={() => open(null)} destroyOnHidden>
        {search.get('alerte') && <Detail id={search.get('alerte')!} pending={pending} onTake={take} onCloseAlert={setClosing} />}
      </SidePanel>
      <CloseAlertModal alert={closing} onClose={() => setClosing(null)} />
    </>
  );
}

function Detail({ id, pending, onTake, onCloseAlert }: { id: string; pending: boolean; onTake: (alert: Alert) => void; onCloseAlert: (alert: Alert) => void }) {
  const { role } = useUser();
  const query = useApi<Alert>(`/alerts/${id}`, { every: 10 });
  return (
    <Loaded query={query}>
      {(alert) => {
        const path = alertTarget(alert, role);
        const manage = canManage(alert, role) && alert.status !== 'CLOSED';
        return (
          <Flex vertical gap="middle">
            <strong style={{ fontSize: 16 }}>{alert.title}</strong>
            <div><StatusTag labels={ALERT_STATUS} value={alert.status} /></div>
            <Descriptions column={1} size="small" items={[
              { label: 'Reçue le', children: dateTime(alert.createdAt) },
              { label: 'Conducteur', children: alert.driverId && role !== 'PARC' ? <Link to={`/conducteurs/${alert.driverId}`}>{driverName(alert.driver)}</Link> : driverName(alert.driver) },
              { label: 'Détail', children: alert.description ?? '-' },
              { label: 'Suivie par', children: alert.handledBy ? fullName(alert.handledBy) : '-' },
              ...(alert.closedAt ? [{ label: 'Clôturée le', children: dateTime(alert.closedAt) }, { label: 'Ce qui a été fait', children: alert.resolutionNote || '-' }] : []),
            ]} />
            {alert.type === 'SOS' && (
              alert.photos.length
                ? <Flex gap="small" wrap>{alert.photos.map((photo, i) => <FileView key={photo.id} id={photo.id} width={200} height={150} alt={`Photo ${i + 1} du SOS`} />)}</Flex>
                : <span className="muted">Aucune photo envoyée par le conducteur.</span>
            )}
            <Flex gap="small" justify="end" wrap>
              {path && alert.status !== 'CLOSED' && <Link to={path}><Button icon={<Map />}>{alert.type === 'SOS' || alert.type === 'GPS_LOST' ? 'Voir sur la carte' : 'Ouvrir la fiche'}</Button></Link>}
              {manage && <Button type={alert.status === 'OPEN' ? 'default' : 'primary'} onClick={() => onCloseAlert(alert)}>Clôturer</Button>}
              {manage && alert.status === 'OPEN' && <Button type="primary" danger={alert.type === 'SOS'} loading={pending} onClick={() => onTake(alert)}>Prendre en charge</Button>}
            </Flex>
          </Flex>
        );
      }}
    </Loaded>
  );
}
