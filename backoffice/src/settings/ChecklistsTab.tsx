import { Button, Flex, Input } from 'antd';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { Loaded, Section } from '../components/ui';
import type { ChecklistItem, Checklists } from '../types';

const TARGETS = [
  { key: 'truck', title: 'Camion' },
  { key: 'trailer', title: 'Remorque' },
] as const;

/** Points de contrôle de l'état des lieux, camion et remorque, tels que le conducteur les coche. */
export default function ChecklistsTab() {
  const query = useApi<Checklists>('/settings/checklists');
  return <Loaded query={query}>{(lists) => <ChecklistsForm key={JSON.stringify(lists)} lists={lists} />}</Loaded>;
}

function ChecklistsForm({ lists }: { lists: Checklists }) {
  const { run, pending } = useAction();
  const [draft, setDraft] = useState<Checklists>(lists);
  const edit = (key: keyof Checklists, change: (items: ChecklistItem[]) => ChecklistItem[]) => setDraft((d) => ({ ...d, [key]: change(d[key]) }));
  const move = (key: keyof Checklists, i: number, by: -1 | 1) =>
    edit(key, (items) => {
      const next = [...items];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
  const labels = (key: keyof Checklists) => draft[key].map((i) => i.label.trim().toLowerCase());
  const problem = TARGETS.some(({ key }) => draft[key].length === 0 || labels(key).some((l, i, all) => !l || all.indexOf(l) !== i));

  return (
    <Section title="Check-lists d’état des lieux">
      <p style={{ marginTop: 0 }}>
        Le conducteur répond à chaque point avant de démarrer. Un point retiré reste lisible dans les états des lieux déjà faits. L’application garde la liste
        d’origine si elle ne peut pas joindre le serveur.
      </p>
      <Flex gap={32} wrap>
        {TARGETS.map(({ key, title }) => (
          <div key={key} style={{ flex: '1 1 340px', minWidth: 'min(300px, 100%)' }}>
            <h3 style={{ marginTop: 0 }}>{title}</h3>
            <Flex vertical gap={8}>
              {draft[key].map((item, i) => (
                <Flex key={item.code ?? `nouveau-${i}`} gap={4} align="center">
                  <Input aria-label={`${title}, point ${i + 1}`} maxLength={80} value={item.label} status={item.label.trim() ? undefined : 'error'}
                    onChange={(event) => edit(key, (items) => items.map((it, j) => (j === i ? { ...it, label: event.target.value } : it)))} />
                  <Button type="text" icon={<ArrowUp />} aria-label={`Monter le point ${i + 1}`} disabled={i === 0} onClick={() => move(key, i, -1)} />
                  <Button type="text" icon={<ArrowDown />} aria-label={`Descendre le point ${i + 1}`} disabled={i === draft[key].length - 1} onClick={() => move(key, i, 1)} />
                  <Button type="text" danger icon={<Trash2 />} aria-label={`Retirer le point ${i + 1}`} disabled={draft[key].length === 1}
                    onClick={() => edit(key, (items) => items.filter((_, j) => j !== i))} />
                </Flex>
              ))}
              <div>
                <Button icon={<Plus />} disabled={draft[key].length >= 20} onClick={() => edit(key, (items) => [...items, { label: '' }])}>Ajouter un point</Button>
              </div>
            </Flex>
          </div>
        ))}
      </Flex>
      {problem && <p className="muted" role="status">Chaque liste a au moins un point, et chaque point un libellé différent.</p>}
      <Flex gap="small" style={{ marginTop: 16 }}>
        <Button type="primary" loading={pending} disabled={problem}
          onClick={() => void run(() => api.put('/settings/checklists', { truck: draft.truck.map((i) => ({ ...i, label: i.label.trim() })), trailer: draft.trailer.map((i) => ({ ...i, label: i.label.trim() })) }), 'Check-lists enregistrées')}>
          Enregistrer
        </Button>
      </Flex>
    </Section>
  );
}
