import { Tabs } from 'antd';
import { useSearchParams } from 'react-router';
import { statusChips, useFilters } from '../components/filters';
import LeaveCalendar from '../components/LeaveCalendar';
import LeaveCounters, { LeaveRulesForm } from '../components/LeaveCounters';
import LeaveTable, { LeaveDrawer } from '../components/LeaveTable';
import { DriverSelect } from '../components/selects';
import { Chips, PageHeader } from '../components/ui';
import { useCounts } from '../components/useCounts';
import { count } from '../format';
import { LEAVE_STATUS } from '../labels';

/** Congés (W9) : demandes à traiter, calendrier d'équipe, compteurs et règles de calcul. */
export default function LeavesPage() {
  const { leaves: waiting } = useCounts();
  const [search, setSearch] = useSearchParams();
  const tab = search.get('onglet') ?? 'demandes';
  const filters = useFilters<{ status: string; driverId?: string }>('conges', { status: 'PENDING' });
  const { status, driverId } = filters.values;
  return (
    <>
      <PageHeader title="Congés" subtitle={waiting === undefined ? undefined : waiting ? `${count(waiting, 'demande')} à traiter.` : 'Aucune demande à traiter. Tout est à jour.'} />
      <Tabs
        activeKey={tab}
        onChange={(onglet) => setSearch({ onglet }, { replace: true })}
        destroyOnHidden
        items={[
          {
            key: 'demandes',
            label: 'Demandes',
            children: (
              <LeaveTable
                params={{ status, driverId }}
                filters={filters}
                empty={status === 'PENDING' ? 'Aucune demande à traiter. Tout est à jour.' : 'Aucun congé ici.'}
                toolbar={(
                  <>
                    <Chips value={status} onChange={(value) => filters.set({ status: value })} options={statusChips(LEAVE_STATUS)} />
                    <DriverSelect value={driverId} onChange={(value: string) => filters.set({ driverId: value })} style={{ width: 200 }} />
                  </>
                )}
              />
            ),
          },
          { key: 'calendrier', label: 'Calendrier', children: <LeaveCalendar /> },
          { key: 'soldes', label: 'Compteurs', children: <LeaveCounters /> },
          { key: 'regles', label: 'Règles', children: <LeaveRulesForm /> },
        ]}
      />
      <LeaveDrawer />
    </>
  );
}
