import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { ApiError, login } from '../api';
import { required } from '../components/ui';
import { Logo } from '../theme';

export default function LoginPage() {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const submit = async ({ email, password }: { email: string; password: string }) => {
    setPending(true);
    setError(undefined);
    try {
      await login(email.trim(), password);
    } catch (e) {
      // Mot de passe correct, mais un compte conducteur ne s'utilise que sur l'application mobile
      const isDriver = e instanceof ApiError && e.status === 400 && e.message.includes('conducteur');
      setError(isDriver ? "Ce compte conducteur s'utilise dans l'application mobile" : (e as Error).message);
      setPending(false);
    }
  };

  return (
    <div className="login">
      <main className="login-card">
        <Logo alt="Convoi" />
        <h1>Connexion au back-office</h1>
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
        <Form layout="vertical" size="large" onFinish={(values) => void submit(values)} requiredMark={false}>
          <Form.Item name="email" label="Adresse e-mail" rules={[...required, { type: 'email', message: 'Adresse invalide' }]}>
            <Input autoComplete="username" autoFocus />
          </Form.Item>
          <Form.Item name="password" label="Mot de passe" rules={required}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={pending} style={{ marginTop: 8 }}>Se connecter</Button>
        </Form>
      </main>
      <p className="login-motto">Du premier transport à la facture</p>
    </div>
  );
}
