import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { activate, ApiError, errorText, login, session } from '../api';
import { required, usePageTitle } from '../components/ui';
import { PASSWORD_HINT, passwordRule, sameAs } from '../password';
import { Logo } from '../theme';

interface Values {
  email: string;
  code?: string;
  password: string;
  again?: string;
}

export default function LoginPage() {
  // Première connexion : la personne a reçu un code et choisit son mot de passe
  const [first, setFirst] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [form] = Form.useForm<Values>();
  // Fermée par le serveur (déconnexion sur un autre poste, mot de passe ou rôle changé, longue absence) : la personne ne l'a pas demandé
  const [closed] = useState(() => session.closed());
  usePageTitle(first ? 'Première connexion' : closed ? 'Session fermée' : 'Connexion');

  const show = (next: boolean) => {
    setFirst(next);
    setError(undefined);
    form.resetFields(['code', 'password', 'again']); // l'adresse déjà saisie est gardée
  };

  const submit = async ({ email, code, password }: Values) => {
    setPending(true);
    setError(undefined);
    let activated = false;
    try {
      if (first) {
        await activate(email.trim(), (code ?? '').trim(), password);
        activated = true;
      }
      await login(email.trim(), password);
    } catch (e) {
      // Mot de passe correct, mais un compte conducteur ne s'utilise que sur l'application mobile
      const isDriver = e instanceof ApiError && e.status === 400 && e.message.includes('conducteur');
      const message = isDriver ? "Ce compte conducteur s'utilise dans l'application mobile" : errorText(e);
      if (activated) show(false); // le code ne sert qu'une fois : la suite se fait avec le mot de passe choisi
      setError(activated ? `Votre mot de passe est enregistré. ${message}` : message);
      setPending(false);
    }
  };

  return (
    <div className="login">
      <main className="login-card">
        <Logo alt="Convoi" />
        <h1>{first ? 'Première connexion' : 'Connexion au back-office'}</h1>
        {closed && (
          <Alert type="warning" showIcon role="alert" style={{ marginBottom: 16 }} title="Votre session a été fermée"
            description="Ce poste ne reçoit plus les alertes ni les SOS. Reconnectez-vous. C’est le cas après une déconnexion depuis un autre poste avec le même compte, un changement de mot de passe ou de rôle, ou une longue absence." />
        )}
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
        <Form form={form} layout="vertical" size="large" validateTrigger="onBlur" onFinish={(values) => void submit(values)} requiredMark={false}>
          <Form.Item name="email" label="Adresse e-mail" rules={[...required, { type: 'email', message: 'Adresse invalide' }]}>
            <Input autoComplete="username" autoFocus />
          </Form.Item>
          {first && (
            <Form.Item name="code" label="Code d’activation" extra="8 caractères, remis par votre administrateur" rules={required}
              normalize={(value: string) => value.toUpperCase().replace(/\s/g, '')}>
              <Input autoComplete="one-time-code" maxLength={8} style={{ letterSpacing: 2 }} />
            </Form.Item>
          )}
          <Form.Item name="password" label={first ? 'Mot de passe à choisir' : 'Mot de passe'} extra={first && PASSWORD_HINT} rules={first ? [...required, passwordRule] : required}>
            <Input.Password autoComplete={first ? 'new-password' : 'current-password'} />
          </Form.Item>
          {first && (
            <Form.Item name="again" label="Mot de passe, une seconde fois" dependencies={['password']} rules={[...required, sameAs('password')]}>
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          )}
          <Button type="primary" htmlType="submit" block loading={pending} style={{ marginTop: 8 }}>{first ? 'Enregistrer et me connecter' : 'Se connecter'}</Button>
          <Button type="link" block disabled={pending} style={{ marginTop: 8 }} onClick={() => show(!first)}>
            {first ? 'J’ai déjà un mot de passe' : 'Première connexion : j’ai un code d’activation'}
          </Button>
        </Form>
      </main>
      <p className="login-motto">Du premier transport à la facture</p>
    </div>
  );
}
