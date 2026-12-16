import { Alert, Button, Col, Form, Input, Modal, Row, Select } from 'antd';
import { useState } from 'react';
import { api, ApiError, useAction } from '../api';
import { useCan } from '../auth';
import { AssignmentTable } from '../components/AssignmentTable';
import { DriverSelect, VehicleSelect } from '../components/selects';
import { DayPicker, PageHeader, required } from '../components/ui';
import { day, driverName, todayIso } from '../format';
import { ASSIGNMENT_STATUS, options } from '../labels';
import type { Assignment } from '../types';

export default function AssignmentsPage() {
  const canEdit = useCan('EXPLOITATION');
  const [status, setStatus] = useState<string>();
  const [truckId, setTruckId] = useState<string>();
  const [editing, setEditing] = useState<Assignment | 'new' | null>(null);
  return (
    <>
      <PageHeader title="Affectations">
        <VehicleSelect kind="trucks" value={truckId} onChange={setTruckId} style={{ width: 200 }} />
        <Select allowClear placeholder="Statut" options={options(ASSIGNMENT_STATUS)} value={status} onChange={setStatus} style={{ width: 140 }} />
        {canEdit && <Button type="primary" onClick={() => setEditing('new')}>Nouvelle affectation</Button>}
      </PageHeader>
      <AssignmentTable params={{ status, truckId }} onEdit={setEditing} />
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

  const submit = async ({ reason, ...values }: Values) => {
    const body = { ...values, trailerId: values.trailerId ?? null };
    const ok = await run(async () => {
      if (assignment) return api.patch(`/assignments/${assignment.id}`, body);
      if (conflicts) return api.post('/assignments/force', { ...body, reason });
      try {
        return await api.post('/assignments', body);
      } catch (error) {
        const taken = error instanceof ApiError ? (error.body as { conflicts?: Assignment[] } | undefined)?.conflicts : undefined;
        if (taken?.length) setConflicts(taken);
        throw error;
      }
    }, assignment ? 'Affectation modifiée' : 'Affectation enregistrée');
    if (ok) onClose();
  };

  return (
    <Modal
      open
      title={assignment ? `Modifier l'affectation de ${driverName(assignment.driver)}` : 'Nouvelle affectation'}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={conflicts ? "Forcer l'affectation" : 'Enregistrer'}
      okButtonProps={{ danger: !!conflicts }}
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
    </Modal>
  );
}
