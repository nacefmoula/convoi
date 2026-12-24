import { Button, Form, Input } from 'antd';
import dayjs from 'dayjs';
import { Container, Truck } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { statusChips, useFilters } from '../components/filters';
import { BreakdownTable, RepairDrawers, RequestTable } from '../components/Repairs';
import { VehicleSelect } from '../components/selects';
import { Chips, DataTable, dueText, FormModal, ObjectCell, PageHeader, PageTabs, required, rowLink, StatusTag } from '../components/ui';
import { useCounts } from '../components/useCounts';
import { count, day, integer } from '../format';
import { REPAIR_STATUS, VEHICLE_STATUS } from '../labels';
import type { Page, Vehicle } from '../types';

/** Maintenance et pannes (W16, W19) : ce que les conducteurs signalent, et les prochaines échéances d'entretien. */
export default function MaintenancePage() {
  const parc = useCan('PARC');
  const { repairs: waiting } = useCounts();
  const [search, setSearch] = useSearchParams();
  const tab = search.get('onglet') ?? (search.has('demande') ? 'demandes' : 'pannes');
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader title="Maintenance et pannes" subtitle={waiting === undefined ? 'Signalées par les conducteurs, traitées par le parc.' : waiting ? `${count(waiting, 'signalement')} à traiter.` : 'Aucun signalement à traiter. Tout est à jour.'}>
        {parc && <Button type="primary" onClick={() => setCreating(true)}>Nouvelle demande de maintenance</Button>}
      </PageHeader>
      <PageTabs
        activeKey={tab}
        onChange={(onglet) => setSearch({ onglet }, { replace: true })}
        destroyOnHidden
        items={[
          { key: 'pannes', label: 'Pannes', children: <Breakdowns /> },
          { key: 'demandes', label: 'Demandes de maintenance', children: <Requests /> },
          { key: 'echeances', label: 'Prochaines échéances', children: <Due /> },
        ]}
      />
      <RepairDrawers />
      <NewRequest open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function Breakdowns() {
  const filters = useFilters<{ status: string }>('pannes', { status: '' });
  const { status } = filters.values;
  return (
    <BreakdownTable params={{ status }} filters={filters} empty={status && status !== 'CLOSED' ? 'Aucune panne ici. Tout est à jour.' : 'Aucune panne.'}
      toolbar={<Chips value={status} onChange={(value) => filters.set({ status: value })} options={statusChips(REPAIR_STATUS, 'Toutes')} />} />
  );
}

function Requests() {
  const filters = useFilters<{ status: string }>('maintenance', { status: '' });
  const { status } = filters.values;
  return (
    <RequestTable params={{ status }} filters={filters} empty={status && status !== 'CLOSED' ? 'Aucune demande ici. Tout est à jour.' : 'Aucune demande de maintenance.'}
      toolbar={<Chips value={status} onChange={(value) => filters.set({ status: value })} options={statusChips(REPAIR_STATUS, 'Toutes')} />} />
  );
}

/** Seuils à partir desquels une échéance ressort. */
const SOON_DAYS = 30;
const SOON_KM = 10_000;

/** Entretiens prévus sur les fiches véhicules, le plus proche d'abord. */
function Due() {
  const navigate = useNavigate();
  const trucks = useApi<Page<Vehicle>>('/trucks', { params: { pageSize: 200 } });
  const trailers = useApi<Page<Vehicle>>('/trailers', { params: { pageSize: 200 } });
  const rows = [...(trucks.data?.items ?? []).map((v) => ({ ...v, kind: 'truck' })), ...(trailers.data?.items ?? []).map((v) => ({ ...v, kind: 'trailer' }))]
    .filter((v) => v.status !== 'RETIRED' && (v.nextMaintenanceAt || v.nextMaintenanceKm))
    .map((v) => ({
      ...v,
      daysLeft: v.nextMaintenanceAt ? dayjs(v.nextMaintenanceAt.slice(0, 10)).diff(dayjs().startOf('day'), 'day') : null,
      kmLeft: v.nextMaintenanceKm ? v.nextMaintenanceKm - (v.mileageKm ?? 0) : null,
    }))
    // Comparables entre elles : part du seuil restante
    .sort((a, b) => urgency(a) - urgency(b));
  return (
    <DataTable
      query={trucks.isSuccess ? trailers : trucks}
      items={trucks.data && trailers.data && rows}
      empty="Aucun entretien prévu. Renseignez la prochaine maintenance sur la fiche des véhicules."
      onRow={rowLink(({ id, kind }) => void navigate(`/${kind === 'truck' ? 'camions' : 'remorques'}/${id}`))}
      columns={[
        { title: 'Véhicule', render: (_, v) => <ObjectCell icon={v.kind === 'truck' ? Truck : Container} title={v.code} detail={v.plate} /> },
        { title: 'Kilométrage', align: 'right', render: (_, v) => (v.kind === 'truck' ? `${integer(v.mileageKm ?? 0)} km` : '-') },
        { title: 'Prochain entretien', render: (_, v) => [v.nextMaintenanceKm && `${integer(v.nextMaintenanceKm)} km`, v.nextMaintenanceAt && day(v.nextMaintenanceAt)].filter(Boolean).join(' ou ') },
        {
          title: 'Reste',
          render: (_, v) => (
            <>
              {v.kmLeft !== null && <StatusTag tone={v.kmLeft < 0 ? 'red' : v.kmLeft <= SOON_KM ? 'gold' : 'green'}>{v.kmLeft < 0 ? `Dépassé de ${integer(-v.kmLeft)} km` : `${integer(v.kmLeft)} km`}</StatusTag>}
              {v.daysLeft !== null && <StatusTag tone={v.daysLeft < 0 ? 'red' : v.daysLeft <= SOON_DAYS ? 'gold' : 'green'}>{v.daysLeft < 0 ? 'Dépassé' : dueText(v.daysLeft)}</StatusTag>}
            </>
          ),
        },
        { title: 'Statut', render: (_, v) => <StatusTag labels={VEHICLE_STATUS} value={v.status} /> },
      ]}
    />
  );
}

const urgency = ({ daysLeft, kmLeft }: { daysLeft: number | null; kmLeft: number | null }) =>
  Math.min(daysLeft === null ? Infinity : daysLeft / SOON_DAYS, kmLeft === null ? Infinity : kmLeft / SOON_KM);

function NewRequest({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { run, pending } = useAction();
  const [kind, setKind] = useState<'trucks' | 'trailers'>('trucks');
  return (
    <FormModal<{ truckId?: string; trailerId?: string; description: string }>
      title="Nouvelle demande de maintenance" open={open} onClose={onClose} pending={pending} okText="Créer la demande"
      onSubmit={(values) => run(() => api.post('/maintenance-requests', values), 'Demande de maintenance créée')}
    >
      <Chips label="Type de véhicule" value={kind} onChange={setKind} options={[{ value: 'trucks', label: 'Camion' }, { value: 'trailers', label: 'Remorque' }]} />
      {/* Un seul des deux champs existe : changer de type efface le véhicule choisi */}
      {kind === 'trucks'
        ? <Form.Item key="truck" name="truckId" label="Camion" rules={required} preserve={false} style={{ marginTop: 16 }}><VehicleSelect kind="trucks" /></Form.Item>
        : <Form.Item key="trailer" name="trailerId" label="Remorque" rules={required} preserve={false} style={{ marginTop: 16 }}><VehicleSelect kind="trailers" /></Form.Item>}
      <Form.Item name="description" label="Travaux à faire" rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
    </FormModal>
  );
}
