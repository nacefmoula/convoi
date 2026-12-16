import { Alert, Button, Form, Input, Typography } from 'antd';
import { useState } from 'react';
import { ApiError, login } from '../api';
import { required } from '../components/ui';
import { GOLD } from '../labels';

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
      <aside className="login-panel">
        <Road />
        <img src="/logo-convoi-panneau.png" alt="Convoi" />
        <p>Du premier transport à la facture</p>
      </aside>
      <main className="login-main">
        <div className="login-form">
          <img src="/logo-convoi.png" alt="" />
          <Typography.Title level={2} style={{ margin: '0 0 24px' }}>Connexion au back-office</Typography.Title>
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
        </div>
      </main>
    </div>
  );
}

/** Motif du panneau : une route en courbe et l'arc doré du logo. */
const Road = () => (
  <svg className="login-road" viewBox="0 0 720 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <g fill="none" stroke="#fff">
      <path d="M-60 930 C 180 700, 420 720, 780 540" strokeWidth="150" strokeOpacity="0.05" />
      <path d="M-60 930 C 180 700, 420 720, 780 540" strokeWidth="3" strokeOpacity="0.4" strokeDasharray="34 26" />
    </g>
    <path d="M-20 812 C 190 600, 430 610, 760 420 C 440 590, 200 590, -20 790 Z" fill={GOLD} />
  </svg>
);
