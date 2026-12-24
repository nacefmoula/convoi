import type { UseQueryResult } from '@tanstack/react-query';
import { Select, type SelectProps } from 'antd';
import { useState } from 'react';
import { useApi } from '../api';
import { fullName } from '../format';
import { VEHICLE_STATUS } from '../labels';
import { useDebounced } from '../sending';
import type { Client, Contract, Driver, Mission, Page, Vehicle } from '../types';

const MAX = { pageSize: 200 };
/** Liste ouverte sans choix à montrer : en attente, en panne, ou vraiment vide. Un échec ne doit pas passer pour « aucun ». */
const nothing = ({ data, isError }: UseQueryResult<unknown>) => (data ? 'Aucun résultat' : isError ? 'Liste indisponible. Réessayez dans un instant.' : 'Chargement…');
const searchable = { showSearch: { optionFilterProp: 'label' }, allowClear: true, style: { width: '100%' } } satisfies SelectProps;

export function DriverSelect(props: SelectProps<string>) {
  const query = useApi<Page<Driver>>('/drivers', { params: { ...MAX, status: 'ACTIVE' } });
  return (
    <Select {...searchable} placeholder="Conducteur" aria-label={props.id ? undefined : 'Conducteur'} loading={query.isFetching} notFoundContent={nothing(query)} {...props}
      options={query.data?.items.map((driver) => ({ value: driver.id, label: fullName(driver) }))} />
  );
}

export function VehicleSelect({ kind, ...props }: SelectProps<string> & { kind: 'trucks' | 'trailers' }) {
  const query = useApi<Page<Vehicle>>(`/${kind}`, { params: MAX });
  return (
    <Select {...searchable} placeholder={kind === 'trucks' ? 'Camion' : 'Remorque'} aria-label={props.id ? undefined : kind === 'trucks' ? 'Camion' : 'Remorque'} loading={query.isFetching} notFoundContent={nothing(query)} {...props}
      options={query.data?.items.filter((v) => v.status !== 'RETIRED').map((v) => ({
        value: v.id,
        label: `${v.code} - ${v.plate}${v.status === 'AVAILABLE' ? '' : ` (${VEHICLE_STATUS[v.status]?.text})`}`,
      }))} />
  );
}

export function ClientSelect(props: SelectProps<string>) {
  const query = useApi<Client[]>('/clients');
  return (
    <Select {...searchable} placeholder="Client" aria-label={props.id ? undefined : 'Client'} loading={query.isFetching} notFoundContent={nothing(query)} {...props}
      options={query.data?.map((client) => ({ value: client.id, label: `${client.name} - ${client.city}` }))} />
  );
}

/** Contrats du client choisi. */
export function ContractSelect({ clientId, ...props }: SelectProps<string> & { clientId?: string | null }) {
  const query = useApi<Contract[]>('/contracts', { params: { clientId }, enabled: !!clientId });
  const contracts = clientId ? query.data : [];
  return (
    <Select {...searchable} placeholder={!clientId ? 'Choisissez un client' : contracts?.length === 0 ? 'Aucun contrat' : 'Contrat'} loading={query.isFetching} notFoundContent={nothing(query)} {...props}
      disabled={props.disabled || !clientId}
      options={contracts?.map((c) => ({ value: c.id, label: c.label ? `${c.number} - ${c.label}` : c.number }))} />
  );
}

/** Missions du client choisi (réservé à l'exploitation). */
export function MissionSelect({ clientId, ...props }: SelectProps<string> & { clientId?: string | null }) {
  const [typed, setTyped] = useState('');
  const q = useDebounced(typed.trim(), 300);
  const query = useApi<Page<Mission>>('/missions', { params: { ...MAX, clientId, q }, enabled: !!clientId });
  // Mission déjà choisie mais absente de la liste reçue : son nom reste affiché
  const items = query.data?.items ?? [];
  const missing = !!props.value && !!clientId && !items.some((m) => m.id === props.value);
  const chosen = useApi<Mission>(`/missions/${props.value}`, { enabled: missing });
  const known = missing && chosen.data ? [...items, chosen.data] : items;
  return (
    <Select {...searchable} showSearch={{ filterOption: false, onSearch: setTyped }} placeholder={clientId ? 'Mission' : 'Choisissez un client'} loading={query.isFetching} notFoundContent={nothing(query)} {...props}
      disabled={props.disabled || !clientId}
      options={clientId ? known.map((m) => ({ value: m.id, label: `${m.reference} - ${m.pickupCity} → ${m.deliveryCity}` })) : []} />
  );
}
