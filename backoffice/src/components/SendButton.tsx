import { MailOutlined } from '@ant-design/icons';
import { Button, Form, Input } from 'antd';
import { useState } from 'react';
import { api, useAction } from '../api';
import { FormModal } from './ui';

/** Envoi du PDF par e-mail (Mailpit pendant la démonstration : rien ne sort du poste). */
export default function SendButton({ path, email, before }: { path: string; email?: string | null; before?: () => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const { run, pending } = useAction();
  return (
    <>
      <Button icon={<MailOutlined />} onClick={() => void (before ? before() : Promise.resolve(true)).then((ok) => ok && setOpen(true))}>Envoyer</Button>
      <FormModal<{ to: string; message?: string }>
        title="Envoyer par e-mail" open={open} onClose={() => setOpen(false)} pending={pending} okText="Envoyer"
        initialValues={{ to: email ?? undefined }}
        onSubmit={({ to, message }) => run(() => api.post(path, { to, message: message || undefined }), `E-mail envoyé à ${to}`)}
      >
        <Form.Item name="to" label="Destinataire" rules={[{ required: true, type: 'email', message: 'Adresse e-mail obligatoire' }]}><Input /></Form.Item>
        <Form.Item name="message" label="Message" extra="Vide : message standard. Le PDF est joint."><Input.TextArea rows={4} maxLength={3000} /></Form.Item>
      </FormModal>
    </>
  );
}
