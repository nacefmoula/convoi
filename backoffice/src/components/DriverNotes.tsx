import { Button, Flex, Form, Input, Typography } from 'antd';
import { NotebookPen, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { dateTime, fullName } from '../format';
import type { DriverNote } from '../types';
import { EmptyState, FormModal, Loaded, Section, useConfirm } from './ui';

/**
 * Notes internes RH sur un conducteur. Visibles de la RH et de l'administrateur seulement (l'API refuse les autres rôles) :
 * le conducteur ne les voit jamais.
 */
export default function DriverNotes({ driverId }: { driverId: string }) {
  const path = `/drivers/${driverId}/notes`;
  const query = useApi<DriverNote[]>(path);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<DriverNote | 'new' | null>(null);
  const note = editing && editing !== 'new' ? editing : null;

  return (
    <Section
      title="Notes internes"
      extra={<Button type="primary" icon={<NotebookPen />} onClick={() => setEditing('new')}>Ajouter une note</Button>}
    >
      <Typography.Paragraph type="secondary">Réservées à la RH et à l'administrateur. Le conducteur ne les voit jamais.</Typography.Paragraph>
      <Loaded query={query}>
        {(notes) => notes.length === 0
          ? <EmptyState icon={NotebookPen} text="Aucune note pour ce conducteur." />
          : (
            <Flex vertical gap="middle">
              {notes.map((n) => (
                <div key={n.id} className="note">
                  <Flex justify="space-between" align="start" gap="middle">
                    <span className="muted">
                      {fullName(n.author)}, le {dateTime(n.createdAt)}{n.updatedAt !== n.createdAt && ` (modifiée le ${dateTime(n.updatedAt)})`}
                    </span>
                    <Flex gap={4}>
                      <Button type="text" size="small" aria-label="Modifier la note" icon={<Pencil size={16} />} onClick={() => setEditing(n)} />
                      <Button type="text" size="small" danger aria-label="Supprimer la note" icon={<Trash2 size={16} />}
                        onClick={() => confirm('Supprimer cette note ?', 'La suppression est écrite dans le journal d\'audit.', () => run(() => api.delete(`/driver-notes/${n.id}`), 'Note supprimée'), true)} />
                    </Flex>
                  </Flex>
                  <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{n.body}</p>
                </div>
              ))}
            </Flex>
          )}
      </Loaded>
      <FormModal<{ body: string }>
        title={note ? 'Modifier la note' : 'Nouvelle note'}
        open={!!editing}
        onClose={() => setEditing(null)}
        pending={pending}
        initialValues={{ body: note?.body ?? '' }}
        onSubmit={({ body }) => run(() => (note ? api.patch(`/driver-notes/${note.id}`, { body }) : api.post(path, { body })), note ? 'Note modifiée' : 'Note ajoutée')}
      >
        <Form.Item name="body" label="Note" rules={[{ required: true, whitespace: true, message: 'Champ obligatoire' }]}>
          <Input.TextArea rows={6} maxLength={4000} showCount />
        </Form.Item>
      </FormModal>
    </Section>
  );
}
