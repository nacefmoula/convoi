import { Form } from 'antd';
import { api, useAction } from '../api';
import type { Mission } from '../types';
import { DriverSelect } from './selects';
import { FormModal } from './ui';

/** Choix du conducteur d'une mission. */
export default function AssignMissionModal({ mission, onClose }: { mission: Mission | null; onClose: () => void }) {
  const { run, pending } = useAction();
  return (
    <FormModal<{ driverId?: string }>
      title={`Conducteur de la mission ${mission?.reference ?? ''}`}
      open={!!mission}
      onClose={onClose}
      pending={pending}
      okText="Affecter"
      initialValues={{ driverId: mission?.driverId ?? undefined }}
      onSubmit={({ driverId }) => run(() => api.post(`/missions/${mission!.id}/assign`, { driverId: driverId ?? null }), 'Mission mise à jour')}
    >
      <Form.Item name="driverId" label="Conducteur" extra="Vide : la mission revient « à affecter »."><DriverSelect /></Form.Item>
    </FormModal>
  );
}
