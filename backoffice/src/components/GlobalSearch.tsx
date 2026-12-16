import { SearchOutlined } from '@ant-design/icons';
import { AutoComplete, Input } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useApi } from '../api';
import { useCan } from '../auth';
import { fullName } from '../format';
import type { Client, Driver, Page, Vehicle } from '../types';

/** Recherche dans les conducteurs, les véhicules et les clients, selon les droits. */
export default function GlobalSearch() {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const ready = q.length >= 2;
  const params = { q, pageSize: 5 };
  const fleet = useCan('PARC', 'EXPLOITATION') && ready;
  const drivers = useApi<Page<Driver>>('/drivers', { params, enabled: useCan('EXPLOITATION', 'RH') && ready });
  const trucks = useApi<Page<Vehicle>>('/trucks', { params, enabled: fleet });
  const trailers = useApi<Page<Vehicle>>('/trailers', { params, enabled: fleet });
  const clients = useApi<Client[]>('/clients', { params: { search: q }, enabled: useCan('COMPTA', 'EXPLOITATION') && ready });

  const group = (label: string, options?: { value: string; label: string }[]) => (ready && options?.length ? [{ label, options }] : []);
  const options = [
    ...group('Conducteurs', drivers.data?.items.map((d) => ({ value: `/conducteurs/${d.id}`, label: fullName(d) }))),
    ...group('Camions', trucks.data?.items.map((t) => ({ value: `/camions/${t.id}`, label: `${t.code} - ${t.plate}` }))),
    ...group('Remorques', trailers.data?.items.map((t) => ({ value: `/remorques/${t.id}`, label: `${t.code} - ${t.plate}` }))),
    ...group('Clients', clients.data?.slice(0, 5).map((c) => ({ value: `/clients/${c.id}`, label: `${c.name} - ${c.city}` }))),
  ];

  return (
    <AutoComplete
      style={{ width: 340 }}
      value={text}
      options={options}
      onChange={(value: string) => !value.startsWith('/') && setText(value)}
      onSelect={(path: string) => {
        setText('');
        void navigate(path);
      }}
      notFoundContent={ready && ![drivers, trucks, trailers, clients].some((s) => s.isFetching) ? 'Aucun résultat' : null}
    >
      <Input prefix={<SearchOutlined />} placeholder="Rechercher un conducteur, un camion, un client" allowClear maxLength={40} />
    </AutoComplete>
  );
}
