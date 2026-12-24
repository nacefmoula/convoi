import { Alert, App, Button, Col, Form, Input, Row } from 'antd';
import { useState } from 'react';
import { api, ApiError, useAction } from '../api';
import { useCan } from '../auth';
import { AssignmentTable } from '../components/AssignmentTable';
import { statusChips, useFilters } from '../components/filters';
import { DriverSelect, VehicleSelect } from '../components/selects';
import { Chips, DayPicker, Dialog, PageHeader, required } from '../components/ui';
import { day, driverName, todayIso } from '../format';
import { ASSIGNMENT_STATUS, equipmentWarningText } from '../labels';
import type { Assignment } from '../types';

export default function AssignmentsPage() {
  const canEdit = useCan('EXPLOITATION');
  const filters = useFilters<{ status: string; truckId?: string }>('affectations', { status: '' });
  const { values, set } = filters;
  const [editing, setEditing] = useState<Assignment | 'new' | null>(null);
  return (
    <>
      <PageHeader title="Affectations" subtitle="Quel conducteur roule avec quel camion, et jusqu'à quand. Une affectation faite ici est fixée : le conducteur ne peut pas la remplacer.">
        {canEdit && <Button type="primary" onClick={() => setEditing('new')}>Nouvelle affectation</Button>}
      </PageHeader>
      <AssignmentTable
        params={values}
        filters={filters}
        onEdit={setEditing}
        emptyAction={canEdit && <Button onClick={() => setEditing('new')}>Nouvelle affectation</Button>}
        toolbar={(
          <>
            <Chips value={values.status} options={statusChips(ASSIGNMENT_STATUS, 'Toutes')} onChange={(status) => set({ status })} />
            <VehicleSelect kind="trucks" value={values.truckId} onChange={(truckId) => set({ truckId })} style={{ width: 200 }} />
          </>
        )}
      />
      {editing && <AssignmentModal assignment={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

interface Values {
  driverId: string;
  truckId: string;
  trailerId?: string | null;
  from: string;
  to: string;
  reason?: string;
}

/** Création ou modification. Si un véhicule est déjà pris, l'exploitation peut forcer avec un motif. */
function AssignmentModal({ assignment, onClose }: { assignment?: Assignment; onClose: () => void }) {
  const [form] = Form.useForm<Values>();
  const [conflicts, setConflicts] = useState<Assignment[]>();
  const { run, pending } = useAction();
  const { message } = App.useApp();

  const submit = async ({ reason, ...values }: Values) => {
    const body = { ...values, trailerId: values.trailerId ?? null };
    const send = async (): Promise<Assignment> => {
      if (assignment) return api.patch(`/assignments/${assignment.id}`, body);
      if (conflicts) return api.post('/assignments/force', { ...body, reason });
      try {
        return await api.post('/assignments', body);
      } catch (error) {
        const taken = error instanceof ApiError ? (error.body as { conflicts?: Assignment[] } | undefined)?.conflicts : undefined;
        if (taken?.length) setConflicts(taken);
        throw error;
      }
    };
    let saved: Assignment | undefined;
    const ok = await run(async () => {
      saved = await send();
    }, assignment ? 'Affectation modifiée' : 'Affectation enregistrée');
    // Avertissement non bloquant : l'affectation est enregistrée, mais un matériel du véhicule a un contrôle échu
    const warnings = saved?.equipmentWarnings;
    if (ok && warnings?.length) void message.warning(`${equipmentWarningText(warnings)} (${[...new Set(warnings.map((w) => w.vehicleCode))].join(', ')}). L'affectation est enregistrée.`, 8);
    if (ok) onClose();
  };

  return (
    <Dialog
      open
      title={assignment ? `Modifier l'affectation de ${driverName(assignment.driver)}` : 'Nouvelle affectation'}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={conflicts ? "Forcer l'affectation" : 'Enregistrer'}
      okButtonProps={conflicts ? { className: 'btn-strong' } : undefined}
      confirmLoading={pending}
      mask={{ closable: false }}
    >
      <Form
        form={form}
        layout="vertical"
        style={{ marginTop: 16 }}
        initialValues={assignment
          ? { truckId: assignment.truckId, trailerId: assignment.trailerId, from: assignment.from, to: assignment.to }
          : { from: todayIso(), to: todayIso() }}
        // Un autre choix doit d'abord être vérifié sans forcer
        onValuesChange={(changed) => !('reason' in changed) && setConflicts(undefined)}
        onFinish={(values) => void submit(values)}
      >
        {!assignment && <Form.Item name="driverId" label="Conducteur" rules={required}><DriverSelect /></Form.Item>}
        <Row gutter={16}>
          <Col span={12}><Form.Item name="truckId" label="Camion" rules={required}><VehicleSelect kind="trucks" /></Form.Item></Col>
          <Col span={12}><Form.Item name="trailerId" label="Remorque"><VehicleSelect kind="trailers" /></Form.Item></Col>
          <Col span={12}><Form.Item name="from" label="Du" rules={required}><DayPicker min={assignment ? undefined : todayIso()} /></Form.Item></Col>
          <Col span={12}><Form.Item name="to" label="Au (inclus)" rules={required}><DayPicker min={todayIso()} /></Form.Item></Col>
        </Row>
        {conflicts && (
          <>
            <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Véhicule déjà affecté"
              description={
                <>
                  {conflicts.map((c) => (
                    <div key={c.id}>{driverName(c.driver)} : {c.truck.code}{c.trailer && ` + ${c.trailer.code}`}, du {day(c.from)} au {day(c.to)}</div>
                  ))}
                  Forcer libère les véhicules de cette affectation. Le motif est conservé.
                </>
              }
            />
            <Form.Item name="reason" label="Motif" rules={[{ required: true, whitespace: true, message: 'Motif obligatoire pour forcer' }]}>
              <Input.TextArea rows={2} maxLength={500} />
            </Form.Item>
          </>
        )}
      </Form>
    </Dialog>
  );
}
