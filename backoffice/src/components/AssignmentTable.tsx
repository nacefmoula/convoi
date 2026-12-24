import { Button, Space, Tooltip } from 'antd';
import { ArrowLeftRight, Ban, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { api, useAction, type Params } from '../api';
import { useCan } from '../auth';
import { day } from '../format';
import { ASSIGNMENT_STATUS, equipmentWarningText } from '../labels';
import type { Assignment } from '../types';
import { PersonCell } from './DriverCells';
import type { Filters } from './filters';
import { Link } from 'react-router';
import { PagedTable, RowActions, StatusTag, useConfirm } from './ui';

export function AssignmentTable({ params, filters, toolbar, emptyAction, onEdit }: { params?: Params; filters?: Filters<object>; toolbar?: ReactNode; emptyAction?: ReactNode; onEdit?: (assignment: Assignment) => void }) {
  const canEdit = useCan('EXPLOITATION');
  const { run } = useAction();
  const confirm = useConfirm();
  const live = ({ status }: Assignment) => status === 'PLANNED' || status === 'ACTIVE';
  return (
    <PagedTable<Assignment>
      path="/assignments"
      params={params}
      filters={filters}
      toolbar={toolbar}
      empty="Aucune affectation. Le conducteur choisit son camion dans l'application, ou vous le faites ici."
      emptyIcon={ArrowLeftRight}
      emptyAction={emptyAction}
      columns={[
        { title: 'Conducteur', render: (_, a) => <PersonCell person={a.driver.user} detail={`${a.truck.code}${a.trailer ? ` + ${a.trailer.code}` : ', sans remorque'}`} /> },
        { title: 'Période', render: (_, a) => `${day(a.from)} → ${day(a.to)}` },
        {
          title: 'Statut',
          render: (_, a) => (
            <Space wrap size={[8, 4]}>
              <StatusTag labels={ASSIGNMENT_STATUS} value={a.status} />
              {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- l'explication s'affiche aussi au clavier */}
              {a.byOffice && live(a) && <Tooltip title="Le conducteur ne peut pas la remplacer : seule l'exploitation la change"><span className="muted" tabIndex={0}>Fixée par le bureau</span></Tooltip>}
              {live(a) && !!a.equipmentWarnings?.length && (
                <Tooltip title={<>{a.equipmentWarnings.map((w) => <div key={w.id}>{w.name} ({w.vehicleCode}) : contrôle échu depuis {w.daysOverdue} j</div>)}<div>Non bloquant : l'affectation reste valable.</div></>}>
                  <Link to={`/materiels?materiel=${a.equipmentWarnings[0].id}`}><StatusTag tone="gold" icon={TriangleAlert}>{equipmentWarningText(a.equipmentWarnings)}</StatusTag></Link>
                </Tooltip>
              )}
              {a.forced && <Tooltip title={`Motif : ${a.forceReason}`}><StatusTag tone="gold" tabIndex={0}>Forcée</StatusTag></Tooltip>}
            </Space>
          ),
        },
        ...(canEdit
          ? [{
              title: '',
              align: 'right' as const,
              render: (_: unknown, a: Assignment) => {
                if (!live(a)) return null;
                const end = () => confirm(
                  "Terminer l'affectation ?", `${a.truck.code}${a.trailer ? ` et ${a.trailer.code}` : ''} seront de nouveau disponibles.`,
                  () => run(() => api.post(`/assignments/${a.id}/end`), 'Affectation terminée'), true,
                );
                return (
                  <RowActions menu={[{ key: 'end', label: "Terminer l'affectation", icon: <Ban />, danger: true, onClick: end }]}>
                    {onEdit && <Button size="small" onClick={() => onEdit(a)}>Modifier</Button>}
                  </RowActions>
                );
              },
            }]
          : []),
      ]}
    />
  );
}
