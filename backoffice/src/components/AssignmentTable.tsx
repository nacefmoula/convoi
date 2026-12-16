import { Button, Space, Tooltip } from 'antd';
import { api, useAction, type Params } from '../api';
import { useCan } from '../auth';
import { day, driverName } from '../format';
import { ASSIGNMENT_STATUS, GOLD } from '../labels';
import type { Assignment } from '../types';
import { PagedTable, StatusTag, useConfirm } from './ui';

export function AssignmentTable({ params, onEdit }: { params?: Params; onEdit?: (assignment: Assignment) => void }) {
  const canEdit = useCan('EXPLOITATION');
  const { run } = useAction();
  const confirm = useConfirm();
  const live = ({ status }: Assignment) => status === 'PLANNED' || status === 'ACTIVE';
  return (
    <PagedTable<Assignment>
      path="/assignments"
      params={params}
      empty="Aucune affectation"
      columns={[
        { title: 'Conducteur', render: (_, a) => driverName(a.driver) },
        { title: 'Camion', render: (_, a) => a.truck.code },
        { title: 'Remorque', render: (_, a) => a.trailer?.code ?? '-' },
        { title: 'Du', dataIndex: 'from', render: day },
        { title: 'Au', dataIndex: 'to', render: day },
        {
          title: 'Statut',
          render: (_, a) => (
            <>
              <StatusTag labels={ASSIGNMENT_STATUS} value={a.status} />
              {a.forced && <Tooltip title={`Motif : ${a.forceReason}`}><StatusTag color={GOLD}>Forcée</StatusTag></Tooltip>}
            </>
          ),
        },
        ...(canEdit
          ? [{
              title: '',
              render: (_: unknown, a: Assignment) => live(a) && (
                <Space>
                  {onEdit && <Button size="small" onClick={() => onEdit(a)}>Modifier</Button>}
                  <Button size="small" danger onClick={() => confirm(
                    "Terminer l'affectation ?", `${a.truck.code}${a.trailer ? ` et ${a.trailer.code}` : ''} seront de nouveau disponibles.`,
                    () => run(() => api.post(`/assignments/${a.id}/end`), 'Affectation terminée'), true,
                  )}>Terminer</Button>
                </Space>
              ),
            }]
          : []),
      ]}
    />
  );
}
