import { Form, Input } from 'antd';
import { changePassword, useAction } from '../api';
import { PASSWORD_HINT, passwordRule, sameAs } from '../password';
import { FormModal, required } from './ui';

/** Changer son propre mot de passe (menu de l'utilisateur). */
export default function PasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { run, pending } = useAction();
  return (
    <FormModal<{ current: string; next: string }>
      open={open}
      title="Changer mon mot de passe"
      width={440}
      pending={pending}
      onClose={onClose}
      onSubmit={({ current, next }) => run(() => changePassword(current, next), 'Mot de passe changé. Vos autres sessions sont fermées.')}
    >
      <Form.Item name="current" label="Mot de passe actuel" rules={required}><Input.Password autoComplete="current-password" /></Form.Item>
      <Form.Item name="next" label="Nouveau mot de passe" extra={PASSWORD_HINT} rules={[...required, passwordRule]}><Input.Password autoComplete="new-password" /></Form.Item>
      <Form.Item name="again" label="Nouveau mot de passe, une seconde fois" dependencies={['next']} rules={[...required, sameAs('next')]}><Input.Password autoComplete="new-password" /></Form.Item>
    </FormModal>
  );
}
