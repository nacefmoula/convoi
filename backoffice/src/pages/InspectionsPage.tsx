import { InspectionTable } from '../components/InspectionTable';
import { useFilters } from '../components/filters';
import { VehicleSelect } from '../components/selects';
import { PageHeader } from '../components/ui';

export default function InspectionsPage() {
  const filters = useFilters<{ truckId?: string; trailerId?: string }>('etats-des-lieux', {});
  const { values, set } = filters;
  return (
    <>
      <PageHeader title="États des lieux" subtitle="Photos et contrôles faits par les conducteurs avant de prendre un véhicule." />
      <InspectionTable
        params={values}
        filters={filters}
        toolbar={(
          <>
            {/* Un état des lieux porte sur un camion ou sur une remorque, jamais les deux */}
            <VehicleSelect kind="trucks" value={values.truckId} style={{ width: 200 }} onChange={(truckId: string) => set({ truckId, trailerId: undefined })} />
            <VehicleSelect kind="trailers" value={values.trailerId} style={{ width: 200 }} onChange={(trailerId: string) => set({ trailerId, truckId: undefined })} />
          </>
        )}
      />
    </>
  );
}
