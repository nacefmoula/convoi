import { AutoComplete, Input, type GetRef } from 'antd';
import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useApi } from '../api';
import { useCan } from '../auth';
import { fullName } from '../format';
import { INVOICE_TYPE } from '../labels';
import type { Client, Driver, Invoice, Mission, Page, Vehicle } from '../types';

const MAC = navigator.platform.startsWith('Mac');

/** Recherche globale (Ctrl+K) : conducteurs, camions, remorques, plaques, missions, factures et clients, selon les droits. */
export default function GlobalSearch() {
  const navigate = useNavigate();
  const field = useRef<GetRef<typeof AutoComplete>>(null);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault(); // le navigateur ouvrirait sa propre recherche
      field.current?.focus();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  const ready = q.length >= 2;
  const params = { q, pageSize: 5 };
  const exploitation = useCan('EXPLOITATION');
  const compta = useCan('COMPTA');
  const fleet = useCan('PARC', 'EXPLOITATION') && ready;
  const drivers = useApi<Page<Driver>>('/drivers', { params, enabled: useCan('EXPLOITATION', 'RH') && ready });
  const trucks = useApi<Page<Vehicle>>('/trucks', { params, enabled: fleet });
  const trailers = useApi<Page<Vehicle>>('/trailers', { params, enabled: fleet });
  const clients = useApi<Client[]>('/clients', { params: { search: q }, enabled: useCan('COMPTA', 'EXPLOITATION') && ready });
  // L'API ne cherche pas dans les missions ni les factures : le tri se fait ici, sur les 200 plus récentes
  const missions = useApi<Page<Mission>>('/missions', { params: { pageSize: 200 }, enabled: exploitation && ready });
  const invoices = useApi<Page<Invoice>>('/invoices', { params: { pageSize: 200 }, enabled: compta && ready });
  const matches = (...fields: (string | null)[]) => fields.join(' ').toLowerCase().includes(q.toLowerCase());

  const group = (label: string, options?: { value: string; label: string }[]) => (ready && options?.length ? [{ label, options }] : []);
  const options = [
    ...group('Conducteurs', drivers.data?.items.map((d) => ({ value: `/conducteurs/${d.id}`, label: fullName(d) }))),
    ...group('Camions', trucks.data?.items.map((t) => ({ value: `/camions/${t.id}`, label: `${t.code} - ${t.plate}` }))),
    ...group('Remorques', trailers.data?.items.map((t) => ({ value: `/remorques/${t.id}`, label: `${t.code} - ${t.plate}` }))),
    ...group('Missions', missions.data?.items.filter((m) => matches(m.reference, m.pickupCity, m.deliveryCity, m.client.name)).slice(0, 5)
      .map((m) => ({ value: `/missions?mission=${m.id}`, label: `${m.reference} - ${m.pickupCity} → ${m.deliveryCity}` }))),
    ...group('Factures', invoices.data?.items.filter((i) => matches(i.number, i.client.name)).slice(0, 5)
      .map((i) => ({ value: `/factures/${i.id}`, label: `${i.number ?? `${INVOICE_TYPE[i.type]} en brouillon`} - ${i.client.name}` }))),
    ...group('Clients', clients.data?.slice(0, 5).map((c) => ({ value: `/clients/${c.id}`, label: `${c.name} - ${c.city}` }))),
  ];
  const searching = [drivers, trucks, trailers, clients, missions, invoices].some((s) => s.isFetching);

  return (
    <AutoComplete
      ref={field}
      style={{ width: 360, flexShrink: 1 }}
      value={text}
      options={options}
      onChange={(value: string) => !value.startsWith('/') && setText(value)}
      onSelect={(path: string) => {
        setText('');
        void navigate(path);
      }}
      notFoundContent={ready && !searching ? 'Aucun résultat' : null}
    >
      <Input variant="filled" prefix={<Search />} suffix={text ? undefined : <span className="kbd">{MAC ? '⌘K' : 'Ctrl K'}</span>}
        placeholder="Conducteur, camion, mission, facture…" aria-label="Recherche globale" allowClear maxLength={40} />
    </AutoComplete>
  );
}
