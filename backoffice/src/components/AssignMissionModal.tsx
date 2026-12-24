import { Form } from 'antd';
import { api, useAction } from '../api';
import type { Mission } from '../types';
import { DriverSelect } from './selects';
import { FormModal, required } from './ui';

/** Choix du conducteur d'une mission ; déjà commencée, elle est reprise par un autre conducteur. */
export default function AssignMissionModal({ mission, onClose }: { mission: Mission | null; onClose: () => void }) {
  const { run, pending } = useAction();
  const relay = mission?.status === 'IN_PROGRESS';
  return (
    <FormModal<{ driverId?: string }>
      title={relay ? `Confier ${mission.reference} à un autre conducteur` : `Conducteur de la mission ${mission?.reference ?? ''}`}
      open={!!mission}
      onClose={onClose}
      pending={pending}
      okText={relay ? 'Confier la mission' : 'Affecter'}
      initialValues={{ driverId: relay ? undefined : mission?.driverId ?? undefined }}
      onSubmit={({ driverId }) => run(() => api.post(`/missions/${mission!.id}/assign`, { driverId: driverId ?? null }), 'Mission mise à jour')}
    >
      <Form.Item name="driverId" label="Conducteur" rules={relay ? required : []}
        extra={relay ? 'Le service du premier conducteur doit être terminé. Les étapes déjà faites sont gardées ; les kilomètres seront à vérifier à la livraison.' : 'Vide : la mission revient « à affecter ».'}>
        <DriverSelect />
      </Form.Item>
    </FormModal>
  );
}
