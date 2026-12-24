import { Button, Form, Input, Switch } from 'antd';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { DataTable, FormModal, ObjectCell, required, RowActions, Section, StatusTag, useConfirm } from '../components/ui';
import { count } from '../format';
import type { ExpenseCategoryOption } from '../types';

/** Catégories de frais proposées aux conducteurs. On renomme et on désactive ; on ne supprime qu'une catégorie jamais utilisée. */
export default function ExpenseCategoriesTab() {
  const query = useApi<ExpenseCategoryOption[]>('/expense-categories');
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<ExpenseCategoryOption | 'new' | null>(null);

  const remove = (c: ExpenseCategoryOption) =>
    confirm(`Supprimer « ${c.label} » ?`, 'Cette catégorie n’a jamais servi. Cette action ne s’annule pas.', () => run(() => api.delete(`/expense-categories/${c.id}`), 'Catégorie supprimée'), true);

  return (
    <Section title="Catégories de frais" extra={<Button type="primary" icon={<Plus />} onClick={() => setEditing('new')}>Ajouter une catégorie</Button>}>
      <p style={{ marginTop: 0 }}>
        Ce que le conducteur peut choisir pour une note de frais. Une catégorie désactivée n’est plus proposée ; les notes déjà saisies la gardent.
        Dans le résultat de gestion, une catégorie ajoutée compte comme « Autre ».
      </p>
      <DataTable<ExpenseCategoryOption>
        query={query}
        items={query.data}
        empty="Aucune catégorie."
        columns={[
          { title: 'Catégorie', render: (_, c) => <ObjectCell title={c.label} detail={c.system ? 'Catégorie d’origine' : 'Ajoutée'} /> },
          { title: 'Notes de frais', render: (_, c) => (c.used ? count(c.used, 'note') : 'Jamais utilisée') },
          {
            title: 'Proposée aux conducteurs',
            render: (_, c) => (
              <Switch checked={c.active} aria-label={`${c.label} proposée`} checkedChildren="Oui" unCheckedChildren="Non"
                onChange={(active) => void run(() => api.patch(`/expense-categories/${c.id}`, { active }), active ? 'Catégorie proposée' : 'Catégorie désactivée')} />
            ),
          },
          { title: 'État', render: (_, c) => <StatusTag tone={c.active ? 'green' : 'neutral'}>{c.active ? 'Active' : 'Désactivée'}</StatusTag> },
          {
            title: '',
            align: 'right',
            render: (_, c) => (
              <RowActions menu={[
                { key: 'rename', label: 'Renommer', icon: <Pencil />, onClick: () => setEditing(c) },
                ...(!c.system && c.used === 0 ? [{ key: 'delete', label: 'Supprimer', icon: <Trash2 />, danger: true, onClick: () => remove(c) }] : []),
              ]} />
            ),
          },
        ]}
      />
      <FormModal<{ label: string }>
        open={editing !== null}
        title={editing === 'new' ? 'Nouvelle catégorie' : 'Renommer la catégorie'}
        initialValues={editing && editing !== 'new' ? { label: editing.label } : {}}
        pending={pending}
        onClose={() => setEditing(null)}
        onSubmit={({ label }) => run(() => (editing === 'new' ? api.post('/expense-categories', { label }) : api.patch(`/expense-categories/${(editing as ExpenseCategoryOption).id}`, { label })), 'Catégorie enregistrée')}
      >
        <Form.Item name="label" label="Nom" rules={required}><Input maxLength={40} /></Form.Item>
      </FormModal>
    </Section>
  );
}
