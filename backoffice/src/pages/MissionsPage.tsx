import { Button, Select } from 'antd';
import { useState } from 'react';
import MissionForm from '../components/MissionForm';
import { MissionTable } from '../components/MissionTable';
import { ClientSelect, DriverSelect } from '../components/selects';
import { PageHeader } from '../components/ui';
import { MISSION_STATUS, options } from '../labels';

export default function MissionsPage() {
  const [status, setStatus] = useState<string>();
  const [driverId, setDriverId] = useState<string>();
  const [clientId, setClientId] = useState<string>();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader title="Missions">
        <ClientSelect value={clientId} onChange={setClientId} style={{ width: 200 }} />
        <DriverSelect value={driverId} onChange={setDriverId} style={{ width: 180 }} />
        <Select allowClear placeholder="Statut" options={options(MISSION_STATUS)} value={status} onChange={setStatus} style={{ width: 130 }} />
        <Button type="primary" onClick={() => setCreating(true)}>Nouvelle mission</Button>
      </PageHeader>
      <MissionTable params={{ status, driverId, clientId }} />
      {creating && <MissionForm onClose={() => setCreating(false)} />}
    </>
  );
}
