import { Form, Input } from 'antd';
import { api, useAction } from '../api';
import type { Alert } from '../types';
import { FormModal } from './ui';

/** Clôture d'une alerte, avec ce qui a été fait. */
export default function CloseAlertModal({ alert, onClose }: { alert: Alert | null; onClose: () => void }) {
  const { run, pending } = useAction();
  return (
    <FormModal<{ note?: string }>
      title={alert?.type === 'SOS' ? 'Clôturer le SOS' : "Clôturer l'alerte"} open={!!alert} onClose={onClose} pending={pending} okText="Clôturer"
      onSubmit={({ note }) => run(() => api.post(`/alerts/${alert!.id}/close`, { note: note || undefined }), alert?.type === 'SOS' ? 'SOS clôturé' : 'Alerte clôturée')}
    >
      <p>{alert?.title}</p>
      <Form.Item name="note" label="Ce qui a été fait (facultatif)"><Input.TextArea rows={3} maxLength={500} /></Form.Item>
    </FormModal>
  );
}
