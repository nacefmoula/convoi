import { Button } from 'antd';
import { useState } from 'react';
import { statusChips, useFilters } from '../components/filters';
import MissionForm from '../components/MissionForm';
import { MissionTable } from '../components/MissionTable';
import { ClientSelect, DriverSelect } from '../components/selects';
import { Chips, PageHeader } from '../components/ui';
import { useCounts } from '../components/useCounts';
import { count } from '../format';
import { MISSION_STATUS } from '../labels';

export default function MissionsPage() {
  const filters = useFilters<{ status: string; driverId?: string; clientId?: string }>('missions', { status: '' });
  const { values, set } = filters;
  const [creating, setCreating] = useState(false);
  const { missions: waiting } = useCounts();
  const create = <Button type="primary" onClick={() => setCreating(true)}>Nouvelle mission</Button>;
  return (
    <>
      <PageHeader title="Missions" subtitle={waiting ? `${count(waiting, 'mission')} sans conducteur.` : 'Toutes les missions ont un conducteur.'}>{create}</PageHeader>
      <MissionTable
        params={values}
        filters={filters}
        emptyAction={<Button onClick={() => setCreating(true)}>Nouvelle mission</Button>}
        toolbar={(
          <>
            <Chips value={values.status} options={statusChips(MISSION_STATUS, 'Toutes')} onChange={(status) => set({ status })} />
            <ClientSelect value={values.clientId} onChange={(clientId) => set({ clientId })} style={{ width: 190 }} />
            <DriverSelect value={values.driverId} onChange={(driverId) => set({ driverId })} style={{ width: 170 }} />
          </>
        )}
      />
      {creating && <MissionForm onClose={() => setCreating(false)} />}
    </>
  );
}
