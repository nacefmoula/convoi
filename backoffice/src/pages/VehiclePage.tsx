import { Button, Descriptions, Flex } from 'antd';
import { Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, changed, useAction, useApi } from '../api';
import { useCan } from '../auth';
import VehicleCostPanel from '../cost/VehicleCostPanel';
import { AssignmentTable } from '../components/AssignmentTable';
import DocumentsPanel from '../components/DocumentsPanel';
import EquipmentOnVehicle from '../components/EquipmentOnVehicle';
import LeasePanel from '../components/LeasePanel';
import { InspectionTable } from '../components/InspectionTable';
import PhotoCard from '../components/PhotoCard';
import { BreakdownTable, RepairDrawers, RequestTable } from '../components/Repairs';
import { DocumentTag, FormModal, Loaded, PageHeader, PageTabs, StatusTag, useConfirm } from '../components/ui';
import VehicleFields, { VEHICLE_TEXT, type VehicleKind } from '../components/VehicleFields';
import { day, driverName, integer, meters, toDay } from '../format';
import { VEHICLE_DOCUMENTS, VEHICLE_STATUS } from '../labels';
import type { VehicleDetail } from '../types';

/** Fiche camion (W13) ou remorque. */
export default function VehiclePage({ kind }: { kind: VehicleKind }) {
  const { id } = useParams();
  const query = useApi<VehicleDetail>(`/${kind}/${id}`);
  return <Loaded query={query} page>{(vehicle) => <Detail key={vehicle.id} kind={kind} vehicle={vehicle} />}</Loaded>;
}

function Detail({ kind, vehicle }: { kind: VehicleKind; vehicle: VehicleDetail }) {
  const text = VEHICLE_TEXT[kind];
  const truck = kind === 'trucks';
  const navigate = useNavigate();
  const canEdit = useCan('PARC');
  const canSeeDrivers = useCan('EXPLOITATION');
  const canSeeCosts = useCan('COMPTA'); // prix de revient : administrateur et comptabilité
  const canSeeLease = useCan('PARC'); // contrats LLD / LOA : parc et administrateur
  const [search, setSearch] = useSearchParams(); // l'onglet ouvert est dans l'adresse
  const [editing, setEditing] = useState(false);
  const { run, pending } = useAction();
  const opened = useRef<object>({}); // valeurs affichées à l'ouverture du formulaire
  const confirm = useConfirm();

  const now = new Date().toISOString();
  const current = vehicle.assignments.find((a) => a.startAt <= now);
  const other = truck ? current?.trailer : current?.truck;
  const params = { [truck ? 'truckId' : 'trailerId']: vehicle.id };

  const initial = { ...vehicle, ...(truck ? {} : { usefulLengthM: Number(vehicle.usefulLengthM ?? 13.6) }), firstRegisteredAt: toDay(vehicle.firstRegisteredAt), nextMaintenanceAt: toDay(vehicle.nextMaintenanceAt) };

  return (
    <>
      <PageHeader
        title={`${truck ? 'Tracteur' : 'Remorque'} ${vehicle.code} - ${vehicle.plate}`}
        tags={<><StatusTag labels={VEHICLE_STATUS} value={vehicle.status} /><DocumentTag status={vehicle.documentStatus} /></>}
        menu={canEdit ? [{
          key: 'delete', label: 'Supprimer', icon: <Trash2 />, danger: true,
          onClick: () => confirm(
            `Supprimer ${vehicle.code} ?`, 'Un véhicule qui a un historique ne se supprime pas : passez-le au statut « Retiré ».',
            async () => {
              if (await run(() => api.delete(`/${kind}/${vehicle.id}`), 'Véhicule supprimé')) void navigate(text.path);
            }, true,
          ),
        }] : undefined}
      >
        {canEdit && <Button type="primary" onClick={() => { opened.current = initial; setEditing(true); }}>Modifier</Button>}
      </PageHeader>
      <PageTabs
        activeKey={search.get('onglet') ?? 'infos'}
        onChange={(onglet) => setSearch({ onglet }, { replace: true })}
        items={[
          {
            key: 'infos',
            label: 'Infos',
            children: (
              <Flex gap="middle" wrap align="start">
                <PhotoCard photoId={vehicle.photoId} path={`/${kind}/${vehicle.id}/photo`} canEdit={canEdit} alt={`Photo de ${vehicle.code}`} />
                <Descriptions bordered size="small" column={1} style={{ flex: 1, minWidth: 'min(360px, 100%)' }}
                  items={[
                    { label: truck ? 'Marque / modèle' : 'Type / marque', children: [vehicle.kind, vehicle.brand, vehicle.model].filter(Boolean).join(' ') },
                    { label: 'Immatriculation', children: vehicle.plate },
                    ...(truck ? [] : [{ label: 'Longueur utile', children: meters(vehicle.usefulLengthM ?? 13.6) }]),
                    { label: 'VIN', children: vehicle.vin || '-' },
                    { label: 'Mise en circulation', children: day(vehicle.firstRegisteredAt) },
                    ...(truck ? [{ label: 'Kilométrage', children: `${integer(vehicle.mileageKm ?? 0)} km` }] : []),
                    {
                      label: 'Conducteur actuel',
                      children: current && canSeeDrivers ? <Link to={`/conducteurs/${current.driverId}`}>{driverName(current.driver)}</Link> : driverName(current?.driver),
                    },
                    {
                      label: truck ? 'Remorque associée' : 'Camion associé',
                      children: other ? <Link to={`${truck ? '/remorques' : '/camions'}/${other.id}`}>{other.code}</Link> : '-',
                    },
                    {
                      label: 'Prochaine maintenance',
                      children: [vehicle.nextMaintenanceKm && `${integer(vehicle.nextMaintenanceKm)} km`, vehicle.nextMaintenanceAt && day(vehicle.nextMaintenanceAt)].filter(Boolean).join(' - ') || '-',
                    },
                  ]}
                />
              </Flex>
            ),
          },
          {
            key: 'documents',
            label: 'Documents',
            children: <DocumentsPanel path={`/${kind}/${vehicle.id}/documents`} itemPath="/vehicle-documents" labels={VEHICLE_DOCUMENTS} canEdit={canEdit} />,
          },
          { key: 'materiels', label: 'Matériels', children: <EquipmentOnVehicle kind={kind} id={vehicle.id} canEdit={canEdit} /> },
          { key: 'affectations', label: 'Affectations', children: <AssignmentTable params={params} /> },
          { key: 'inspections', label: 'États des lieux', children: <InspectionTable params={params} /> },
          { key: 'pannes', label: 'Pannes', children: <BreakdownTable params={params} /> },
          { key: 'maintenance', label: 'Maintenance', children: <RequestTable params={params} /> },
          ...(canSeeCosts ? [{ key: 'couts', label: 'Coûts', children: <VehicleCostPanel kind={kind} id={vehicle.id} /> }] : []),
          ...(canSeeLease ? [{ key: 'lld', label: 'LLD / LOA', children: <LeasePanel kind={kind} id={vehicle.id} canEdit /> }] : []),
        ]}
      />
      <RepairDrawers />
      <FormModal title={`Modifier ${vehicle.code}`} open={editing} onClose={() => setEditing(false)} pending={pending} width={640}
        initialValues={initial}
        onSubmit={(values) => run(() => api.patch(`/${kind}/${vehicle.id}`, changed(opened.current, values)), 'Modifications enregistrées')}>
        <VehicleFields kind={kind} />
      </FormModal>
    </>
  );
}
