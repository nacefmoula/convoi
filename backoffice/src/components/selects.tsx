import { Select, type SelectProps } from 'antd';
import { useApi } from '../api';
import { fullName } from '../format';
import { VEHICLE_STATUS } from '../labels';
import type { Client, Contract, Driver, Mission, Page, Vehicle } from '../types';

const MAX = { pageSize: 200 };
const searchable = { showSearch: { optionFilterProp: 'label' }, allowClear: true, style: { width: '100%' } } satisfies SelectProps;

export function DriverSelect(props: SelectProps) {
  const { data, isFetching } = useApi<Page<Driver>>('/drivers', { params: { ...MAX, status: 'ACTIVE' } });
  return (
    <Select {...searchable} placeholder="Conducteur" aria-label={props.id ? undefined : 'Conducteur'} loading={isFetching} {...props}
      options={data?.items.map((driver) => ({ value: driver.id, label: fullName(driver) }))} />
  );
}

export function VehicleSelect({ kind, ...props }: SelectProps & { kind: 'trucks' | 'trailers' }) {
  const { data, isFetching } = useApi<Page<Vehicle>>(`/${kind}`, { params: MAX });
  return (
    <Select {...searchable} placeholder={kind === 'trucks' ? 'Camion' : 'Remorque'} aria-label={props.id ? undefined : kind === 'trucks' ? 'Camion' : 'Remorque'} loading={isFetching} {...props}
      options={data?.items.filter((v) => v.status !== 'RETIRED').map((v) => ({
        value: v.id,
        label: `${v.code} - ${v.plate}${v.status === 'AVAILABLE' ? '' : ` (${VEHICLE_STATUS[v.status]?.text})`}`,
      }))} />
  );
}

export function ClientSelect(props: SelectProps) {
  const { data, isFetching } = useApi<Client[]>('/clients');
  return (
    <Select {...searchable} placeholder="Client" aria-label={props.id ? undefined : 'Client'} loading={isFetching} {...props}
      options={data?.map((client) => ({ value: client.id, label: `${client.name} - ${client.city}` }))} />
  );
}

/** Contrats du client choisi. */
export function ContractSelect({ clientId, ...props }: SelectProps & { clientId?: string | null }) {
  const { data } = useApi<Contract[]>('/contracts', { params: { clientId }, enabled: !!clientId });
  const contracts = clientId ? data : [];
  return (
    <Select {...searchable} placeholder={!clientId ? 'Choisissez un client' : contracts?.length === 0 ? 'Aucun contrat' : 'Contrat'} {...props}
      disabled={props.disabled || !clientId}
      options={contracts?.map((c) => ({ value: c.id, label: c.label ? `${c.number} - ${c.label}` : c.number }))} />
  );
}

/** Missions du client choisi (réservé à l'exploitation). */
export function MissionSelect({ clientId, ...props }: SelectProps & { clientId?: string | null }) {
  const { data } = useApi<Page<Mission>>('/missions', { params: { ...MAX, clientId }, enabled: !!clientId });
  return (
    <Select {...searchable} placeholder={clientId ? 'Mission' : 'Choisissez un client'} {...props} disabled={props.disabled || !clientId}
      options={clientId ? data?.items.map((m) => ({ value: m.id, label: `${m.reference} - ${m.pickupCity} → ${m.deliveryCity}` })) : []} />
  );
}
