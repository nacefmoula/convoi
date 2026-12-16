import { Alert, Button, Card, Flex, Form, Input, Typography } from 'antd';
import { useState } from 'react';
import { ApiError, login } from '../api';
import { required } from '../components/ui';
import { BLACK, BLUE } from '../labels';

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
    <Flex justify="center" align="center" style={{ minHeight: '100%', background: BLACK }}>
      <Card style={{ width: 380 }}>
        <Typography.Title level={2} style={{ color: BLUE, margin: 0 }}>Convoi</Typography.Title>
        <Typography.Paragraph type="secondary">Back-office</Typography.Paragraph>
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
        <Form layout="vertical" onFinish={(values) => void submit(values)} requiredMark={false}>
          <Form.Item name="email" label="Adresse e-mail" rules={[...required, { type: 'email', message: 'Adresse invalide' }]}>
            <Input autoComplete="username" autoFocus />
          </Form.Item>
          <Form.Item name="password" label="Mot de passe" rules={required}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={pending}>Se connecter</Button>
        </Form>
      </Card>
    </Flex>
  );
}
