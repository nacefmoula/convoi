import { useState } from 'react';
import { InspectionTable } from '../components/InspectionTable';
import { VehicleSelect } from '../components/selects';
import { PageHeader } from '../components/ui';

export default function InspectionsPage() {
  const [truckId, setTruckId] = useState<string>();
  const [trailerId, setTrailerId] = useState<string>();
  return (
    <>
      <PageHeader title="États des lieux">
        {/* Un état des lieux porte sur un camion ou sur une remorque, jamais les deux */}
        <VehicleSelect kind="trucks" value={truckId} style={{ width: 200 }} onChange={(id: string) => { setTruckId(id); setTrailerId(undefined); }} />
        <VehicleSelect kind="trailers" value={trailerId} style={{ width: 200 }} onChange={(id: string) => { setTrailerId(id); setTruckId(undefined); }} />
      </PageHeader>
      <InspectionTable params={{ truckId, trailerId }} />
    </>
  );
}
