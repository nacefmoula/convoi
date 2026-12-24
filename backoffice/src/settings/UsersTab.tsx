import { Button, Form, Input, Select } from 'antd';
import { KeyRound, Pencil, UserCheck, UserPlus, UserX } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, emptyToNull, useAction } from '../api';
import ActivationCode from '../components/ActivationCode';
import { SearchField, useFilters } from '../components/filters';
import { FormModal, ObjectCell, PagedTable, required, RowActions, Section, StatusTag, useConfirm, useNotice } from '../components/ui';
import { useUser } from '../auth';
import { ROLES, USER_STATE } from '../labels';
import type { Activation, AppUser, Role } from '../types';

/** Rôles de bureau : un conducteur se crée depuis la page Conducteurs (il a sa fiche, ses documents, ses appareils). */
const OFFICE_ROLES = (Object.keys(ROLES) as Role[]).filter((role) => role !== 'CONDUCTEUR');
const ROLE_OPTIONS = OFFICE_ROLES.map((role) => ({ value: role, label: ROLES[role] }));

/** Utilisateurs et rôles : liste, création, rôle, désactivation, réinitialisation du mot de passe. */
export default function UsersTab() {
  const me = useUser();
  const notice = useNotice();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const filters = useFilters<{ q?: string; role?: Role }>('utilisateurs', {});
  const [editing, setEditing] = useState<AppUser | 'new' | null>(null);

  const showCode = (title: string, activation: Activation) =>
    notice('success', { title, content: <ActivationCode {...activation} office /> });

  const create = (values: object) =>
    run(async () => {
      const { user, ...activation } = await api.post<{ user: AppUser } & Activation>('/users', emptyToNull(values));
      showCode(`${user.firstName} ${user.lastName} est enregistré`, activation);
    });
  const update = (user: AppUser, values: object) => run(() => api.patch(`/users/${user.id}`, emptyToNull(values)), 'Utilisateur enregistré');
  const toggle = (user: AppUser) =>
    user.isActive
      ? confirm(`Désactiver ${user.firstName} ${user.lastName} ?`, 'Ses sessions sont fermées et il ne peut plus se connecter. Rien n’est supprimé.', () => run(() => api.patch(`/users/${user.id}`, { isActive: false }), 'Utilisateur désactivé'), true)
      : void run(() => api.patch(`/users/${user.id}`, { isActive: true }), 'Utilisateur réactivé');
  const reset = (user: AppUser) =>
    confirm(
      `Réinitialiser le mot de passe de ${user.firstName} ${user.lastName} ?`,
      'L’ancien mot de passe ne fonctionnera plus et ses sessions seront fermées. Un code d’activation lui permettra d’en choisir un nouveau.',
      () => run(async () => {
        showCode('Nouveau code d’activation', await api.post<Activation>(`/users/${user.id}/activation-code`));
      }),
    );

  return (
    <Section title="Utilisateurs et rôles" extra={<Button type="primary" icon={<UserPlus />} onClick={() => setEditing('new')}>Nouvel utilisateur</Button>}>
      <p style={{ marginTop: 0 }}>
        Comptes du bureau. Les conducteurs se gèrent depuis <Link to="/conducteurs">Conducteurs</Link>. Il reste toujours au moins un administrateur actif.
      </p>
      <PagedTable<AppUser>
        path="/users"
        params={{ q: filters.values.q, role: filters.values.role }}
        filters={filters}
        toolbar={(
          <>
            <SearchField value={filters.values.q} onChange={(value) => filters.set({ q: value || undefined })} placeholder="Nom ou e-mail" />
            <Select allowClear aria-label="Rôle" placeholder="Tous les rôles" style={{ minWidth: 200 }} value={filters.values.role} options={[...ROLE_OPTIONS, { value: 'CONDUCTEUR', label: ROLES.CONDUCTEUR }]}
              onChange={(role?: Role) => filters.set({ role })} />
          </>
        )}
        empty="Aucun utilisateur ne correspond."
        columns={[
          { title: 'Utilisateur', render: (_, u) => <ObjectCell title={`${u.firstName} ${u.lastName}${u.id === me.id ? ' (vous)' : ''}`} detail={u.email} /> },
          { title: 'Rôle', render: (_, u) => ROLES[u.role] },
          { title: 'État', render: (_, u) => <StatusTag labels={USER_STATE} value={u.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
          {
            title: '',
            align: 'right',
            render: (_, u) => u.driver ? (
              <Link to={`/conducteurs/${u.driver.id}`}>Voir la fiche</Link>
            ) : (
              <RowActions menu={u.id === me.id ? [] : [
                { key: 'edit', label: 'Modifier', icon: <Pencil />, onClick: () => setEditing(u) },
                { key: 'reset', label: 'Réinitialiser le mot de passe', icon: <KeyRound />, onClick: () => reset(u) },
                { key: 'toggle', label: u.isActive ? 'Désactiver' : 'Réactiver', icon: u.isActive ? <UserX /> : <UserCheck />, danger: u.isActive, onClick: () => toggle(u) },
              ]} />
            ),
          },
        ]}
      />
      <FormModal<Record<string, string>>
        open={editing !== null}
        title={editing === 'new' ? 'Nouvel utilisateur' : 'Modifier l’utilisateur'}
        initialValues={editing && editing !== 'new' ? editing : { role: 'EXPLOITATION' }}
        pending={pending}
        okText={editing === 'new' ? 'Créer le compte' : 'Enregistrer'}
        onClose={() => setEditing(null)}
        onSubmit={(values) => (editing === 'new' ? create(values) : update(editing as AppUser, { firstName: values.firstName, lastName: values.lastName, phone: values.phone, role: values.role }))}
      >
        <Form.Item name="firstName" label="Prénom" rules={required}><Input maxLength={80} /></Form.Item>
        <Form.Item name="lastName" label="Nom" rules={required}><Input maxLength={80} /></Form.Item>
        {editing === 'new' && <Form.Item name="email" label="Adresse e-mail" rules={[...required, { type: 'email', message: 'Adresse invalide' }]}><Input /></Form.Item>}
        <Form.Item name="phone" label="Téléphone"><Input maxLength={30} /></Form.Item>
        <Form.Item name="role" label="Rôle" rules={required} extra="Le rôle fixe ce que la personne peut voir et faire. Il prend effet à sa prochaine connexion.">
          <Select options={ROLE_OPTIONS} />
        </Form.Item>
      </FormModal>
    </Section>
  );
}
